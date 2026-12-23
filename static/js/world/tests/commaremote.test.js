// The live mirror (commaremote.js): touches as the comma's messages, and the /screen connection's states.
import { describe, test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { CommaRemote, HOLD_MS, Touch, screenPoint } from '../../commaremote.js';

describe('touches on the mirror', () => {
  test('a point is a fraction of the picture, kept on it', () => {
    const rect = { left: 100, top: 50, width: 1072, height: 480 };
    assert.deepEqual(screenPoint(636, 290, rect), [0.5, 0.5]);
    assert.deepEqual(screenPoint(0, 9999, rect), [0, 1]);
    assert.deepEqual(screenPoint(5, 5, { left: 0, top: 0, width: 0, height: 0 }), [0, 0]);
  });

  test('one finger: down, moves, up, and repeats while held', () => {
    const sent = [], t = new Touch((m) => sent.push(m));
    assert.ok(t.down(7, [0.5, 0.5], 1000));
    assert.equal(t.down(8, [0.1, 0.1], 1001), false);
    t.move(8, [0.2, 0.2], 1002);
    t.hold(1000 + HOLD_MS - 1);
    t.hold(1000 + HOLD_MS);
    t.move(7, [0.4, 0.5], 1300);
    t.up(8, [0, 0], 1301);
    t.up(7, [0.3, 0.5], 1310);
    t.hold(9999);
    assert.deepEqual(sent.map(m => [m.phase, m.x, m.t]), [['down', 0.5, 1000], ['move', 0.5, 1250], ['move', 0.4, 1300], ['up', 0.3, 1310]]);
  });

  test('a cancelled touch says so once', () => {
    const sent = [], t = new Touch((m) => sent.push(m.phase || m.type));
    t.cancel();
    t.down(1, [0, 0], 0);
    t.cancel(2);
    t.cancel(1);
    t.up(1, [0, 0], 5);
    assert.deepEqual(sent, ['down', 'cancel']);
  });
});

describe('the comma’s screen connection', () => {
  const sockets = [];
  class FakeSocket {
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 1; this.sent = []; sockets.push(this); }
    send(text) { this.sent.push(JSON.parse(text)); }
    close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.(); }
    say(msg) { this.onmessage({ data: JSON.stringify(msg) }); }
  }
  const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const start = (sign) => {
    const states = [], remote = new CommaRemote({ sign, onState: (s) => states.push(s) });
    remote.start();
    return { states, remote };
  };

  beforeEach(() => {
    sockets.length = 0;
    globalThis.WebSocket = FakeSocket;
    globalThis.location = { protocol: 'http:', host: '127.0.0.1:18088' };
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  });
  afterEach(() => mock.timers.reset());

  test('signs the nonce, then follows the comma’s state', async () => {
    const { states, remote } = start(async (nonce) => ({ publicKey: 'key', signature: `sig ${nonce}` }));
    const ws = sockets[0];
    assert.equal(ws.url, 'ws://127.0.0.1:18088/screen');
    ws.say({ type: 'hello', nonce: 'abc' });
    await settle();
    assert.deepEqual(ws.sent, [{ type: 'auth', publicKey: 'key', signature: 'sig abc' }]);
    ws.say({ type: 'ready' });
    ws.say({ type: 'state', state: 'on' });
    ws.say({ type: 'state', state: 'asleep' });
    ws.say({ type: 'state', state: 'unavailable' });
    assert.deepEqual(states, ['connecting', 'on', 'asleep', 'off']);
    remote.stop();
  });

  test('a comma without the socket: the mirror draws itself, and it is tried again later', () => {
    const { states, remote } = start(async () => ({}));
    sockets[0].close();
    assert.deepEqual(states, ['connecting', 'off']);
    mock.timers.tick(9000);
    assert.equal(sockets.length, 1);
    mock.timers.tick(1000);
    assert.equal(sockets.length, 2);
    remote.stop();
    mock.timers.tick(60000);
    assert.equal(sockets.length, 2);
  });

  test('no key yet, no answer, or no app: off', async () => {
    const noKey = start(async () => { throw new Error('no key yet'); });
    sockets[0].say({ type: 'hello', nonce: 'abc' });
    await settle();
    assert.equal(noKey.remote.state, 'off');
    noKey.remote.stop();
    const silent = start(async () => ({}));
    mock.timers.tick(3000);
    assert.equal(silent.remote.state, 'off');
    silent.remote.stop();
    const browser = start(null);
    assert.equal(browser.remote.state, 'off');
    assert.equal(sockets.length, 2);
  });

  test('a lost link lets go of the touch and comes back soon', async () => {
    const { remote } = start(async () => ({}));
    sockets[0].say({ type: 'state', state: 'on' });
    remote.touch.down(1, [0.5, 0.5], 0);
    sockets[0].close();
    assert.equal(remote.touch.active, false);
    assert.equal(remote.state, 'off');
    mock.timers.tick(1000);
    assert.equal(sockets.length, 2);
    remote.stop();
  });
});
