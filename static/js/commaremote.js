// The comma's own screen in the camera view's Mirror (roadcam.js): the picture its UI has drawn, from sunnypilot's
// webhud /screen socket (relayed by the app like /ws), and touches back, which the comma takes as it takes a finger.
// So it always looks like the comma's screen, whatever version it runs, and shows its menus too.
// The comma asks for proof that this device may log in to it over SSH: the app signs the connection's nonce with its
// key (CommaManager.kt /sign), which the Comma tab puts on the comma. Without the app, the key or a comma that has
// the socket, the state is 'off' and the mirror draws the driving screen itself (commaui.js).
const PING_MS = 2000;
const DEAD_MS = 7000;           // nothing at all from the comma for this long: the link is gone
const RETRY_MS = 1000;          // after a link that worked
const RETRY_OFF_MS = 10000;     // after one that didn't: an older comma, or its key isn't in yet
const START_MS = 3000;          // the mirror waits this long for the comma's screen before it draws its own
export const HOLD_MS = 250;     // a held touch is repeated this often; the comma lets go of one after a second without

/** Where a point of the page lands on the picture in `rect`: [x, y] from 0 to 1, kept on it. */
export function screenPoint(clientX, clientY, rect) {
  const at = (v, from, size) => (size > 0 ? Math.min(1, Math.max(0, (v - from) / size)) : 0);
  return [at(clientX, rect.left, rect.width), at(clientY, rect.top, rect.height)];
}

/** One finger on the picture as the comma's touch messages: down, moves, up; repeated while it's held still. */
export class Touch {
  constructor(send) {
    this.send = send;
    this.id = null;
    this.at = null;
    this.sentAt = 0;
  }

  get active() { return this.id !== null; }

  down(id, point, now) {
    if (this.active) return false;   // one finger, as the comma's menus take it
    this.id = id;
    this.emit('down', point, now);
    return true;
  }

  move(id, point, now) { if (id === this.id) this.emit('move', point, now); }

  up(id, point, now) {
    if (id !== this.id) return;
    this.emit('up', point, now);
    this.id = null;
  }

  cancel(id = this.id) {
    if (!this.active || id !== this.id) return;
    this.id = null;
    this.send({ type: 'cancel' });
  }

  hold(now) { if (this.active && now - this.sentAt >= HOLD_MS) this.emit('move', this.at, now); }

  emit(phase, point, now) {
    this.at = point;
    this.sentAt = now;
    this.send({ type: 'touch', phase, x: point[0], y: point[1], t: now });
  }
}

export class CommaRemote {
  /** sign(nonce) resolves to {publicKey, signature}, or is null outside the app. onState is called on each change. */
  constructor({ sign, onState }) {
    this.sign = sign;
    this.onState = onState;
    this.state = 'off';          // off, connecting, on, asleep
    this.ws = null;
    this.running = false;
    this.picture = null;         // the newest frame, an ImageBitmap
    this.fresh = false;          // it hasn't been drawn yet
    this.seq = 0;                // frames as they come in: they can finish decoding out of order
    this.drawnSeq = 0;
    this.touch = new Touch((msg) => this.send(msg));
  }

  /** The comma's screen is here (or asleep), to be shown and touched. */
  get live() { return this.state === 'on' || this.state === 'asleep'; }

  start() {
    if (this.running) return;
    this.running = true;
    if (!this.sign) return;
    this.setState('connecting');
    this.startTimer = setTimeout(() => { if (this.state === 'connecting') this.setState('off'); }, START_MS);
    this.connect();
  }

  stop() {
    this.running = false;
    clearTimeout(this.startTimer);
    clearTimeout(this.retryTimer);
    this.drop();
    this.state = 'off';
  }

  setState(state) {
    if (state === this.state) return;
    this.state = state;
    if (state !== 'on') this.clearPicture();
    this.onState(state);
  }

  clearPicture() {
    this.drawnSeq = this.seq;    // those still decoding are old by now
    if (this.picture) this.picture.close();
    this.picture = null;
    this.fresh = true;
  }

  drop() {
    clearInterval(this.pingTimer);
    this.touch.cancel();
    const ws = this.ws;
    this.ws = null;
    if (ws) { try { ws.close(); } catch { /* gone */ } }
    this.clearPicture();
  }

  send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  connect() {
    clearTimeout(this.retryTimer);
    if (!this.running) return;
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/screen`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.heardAt = performance.now();
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.heardAt = performance.now();
      if (typeof ev.data === 'string') this.onText(ws, ev.data);
      else this.onFrame(ev.data);
    };
    ws.onclose = () => this.lost(ws);
    ws.onerror = () => ws.close();
    this.pingTimer = setInterval(() => {
      if (performance.now() - this.heardAt > DEAD_MS) this.lost(ws);
      else this.send({ type: 'ping' });
    }, PING_MS);
  }

  lost(ws) {
    if (this.ws !== ws) return;
    const worked = this.live;
    this.drop();
    if (!this.running) return;
    if (worked) this.setState('off');   // the mirror draws the screen itself meanwhile
    this.retryTimer = setTimeout(() => this.connect(), worked ? RETRY_MS : RETRY_OFF_MS);
    if (this.state === 'connecting') this.setState('off');
  }

  async onText(ws, text) {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (msg.type === 'hello') {
      try {
        const { publicKey, signature } = await this.sign(msg.nonce);
        if (this.ws === ws) this.send({ type: 'auth', publicKey, signature });
      } catch {
        this.lost(ws);   // no key yet
      }
    } else if (msg.type === 'state') {
      this.setState(msg.state === 'on' || msg.state === 'asleep' ? msg.state : 'off');
    }
  }

  async onFrame(data) {
    const seq = ++this.seq;
    let picture;
    try { picture = await createImageBitmap(new Blob([data], { type: 'image/jpeg' })); } catch { return; }
    if (seq <= this.drawnSeq || !this.running) { picture.close(); return; }
    this.drawnSeq = seq;
    if (this.picture) this.picture.close();
    this.picture = picture;
    this.fresh = true;
  }
}
