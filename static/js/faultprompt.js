// After a drive with faults: the comma bookmarks every fault disengagement and collision warning by itself (webhud
// bookmarks.py FaultWatcher, only on the owner's own fork with a GitHub repo set). Once the car is in Park, this
// offers to send that drive's faults to GitHub as one issue, with a note. "Not now" stops it asking about them;
// closing it asks again at the next stop in Park. Faults from an earlier drive are offered as "your last drive".
import { api, el, setClass } from './util.js';

const POLL_MS = 15000;
const GEAR_PARK = new Set(['park', 'gear_P']);

/** The faults still to offer: marked automatically, never submitted, queued or put off with "Not now". */
export function pendingFaults(list) {
  if (!list || !list.faultsOn || !Array.isArray(list.bookmarks)) return [];
  return list.bookmarks.filter(b => b.auto && !b.dismissed && !b.issue && !b.queued && !b.submitting).reverse();
}

/** In Park and standing: the drive is over (or not begun). */
export function parked(state) {
  const cs = state && state.op && state.op.carState;
  const v = state && state.fisker && state.fisker.vehicle;
  const gear = (cs && cs.gear) || (v && v.gear) || '';
  const speed = cs ? Math.abs(cs.vEgo || 0) : v && v.speedKph != null ? v.speedKph / 3.6 : 0;
  return GEAR_PARK.has(gear) && speed < 0.5;
}

export class FaultPrompt {
  constructor(app) {
    this.app = app;
    this.list = null;
    this.polledAt = -1e9;
    this.closedWhileParked = false;   // closed (not "Not now"): ask again after the next drive
    this.node = null;
    this.busy = false;
  }

  /** Once a second, from the app's watchdog. */
  tick() {
    const comma = this.app.commaConnected;
    const now = performance.now();
    const isParked = parked(this.app.state);
    if (!isParked) this.closedWhileParked = false;
    if (comma && now - this.polledAt > POLL_MS) {
      this.polledAt = now;
      api('/api/bookmarks').then(r => { this.list = r; this.render(); }).catch(() => { this.list = null; this.render(); });
    }
    this.render();
  }

  get pending() { return pendingFaults(this.list); }

  render() {
    const pending = this.pending;
    const show = this.app.commaConnected && pending.length > 0 && parked(this.app.state) && !this.closedWhileParked;
    if (!show) { if (this.node && !this.busy) { this.node.remove(); this.node = null; } return; }
    const key = pending.map(b => b.id).join(',');
    if (this.node && this.node.dataset.key === key) return;
    if (this.node) this.node.remove();
    const recording = this.list.recordingRoute;
    const thisDrive = pending.every(b => b.route === recording);
    const note = el('textarea.cm-field', { rows: 2, placeholder: 'Anything to add? (goes in the issue)', style: { height: 'auto', padding: '8px 12px' } });
    const status = el('p.desc');
    const ids = pending.map(b => b.id);
    const done = () => { if (this.node) this.node.remove(); this.node = null; this.busy = false; };
    const submit = el('button.btn.primary', { onclick: async () => {
      this.busy = true;
      submit.disabled = true;
      status.textContent = 'Sending…';
      try {
        await api('/api/bookmarks/submit', { method: 'POST', body: { ids, note: note.value.trim() ? note.value.trim() : undefined } });
        this.app.toast('Sending. Comma → Bookmarks shows how it goes.', 4000);
        this.list = null;
        this.polledAt = -1e9;
        done();
      } catch (e) {
        status.textContent = `Couldn't send: ${e.message}`;
        submit.disabled = false;
        this.busy = false;
      }
    } }, pending.length > 1 ? `Submit all ${pending.length}` : 'Submit');
    const notNow = el('button.btn', { onclick: async () => {
      try { await api('/api/bookmarks/dismiss', { method: 'POST', body: { ids } }); } catch (e) { this.app.toast(e.message, 4000); }
      this.list = null;
      this.polledAt = -1e9;
      done();
    } }, 'Not now');
    const close = el('button.btn', { onclick: () => { this.closedWhileParked = true; done(); } }, 'Later');
    const items = pending.slice(0, 6).map(b => el('li', el('b', b.localTime || new Date(b.time * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })),
      ' ', b.fault || 'Fault'));
    if (pending.length > 6) items.push(el('li', `and ${pending.length - 6} more`));
    this.node = el('div.faultprompt.card', { dataset: { key }, role: 'dialog', 'aria-label': 'Faults on the drive' },
      el('h3', pending.length > 1 ? `${pending.length} faults were detected on ${thisDrive ? 'this' : 'your last'} drive`
        : `A fault was detected on ${thisDrive ? 'this' : 'your last'} drive`),
      el('ul', items),
      el('p.desc', (this.list.github || {}).via === 'relay'
        ? `Send the log, video and GPS track around each one to ${(this.list.github || {}).maintainer || 'the fork\'s maintainer'}, who maintains your sunnypilot, to look into?`
        : 'Send the log and video around each one to GitHub as an issue?'),
      note, status,
      el('div.btns', submit, notNow, close));
    document.getElementById('app').append(this.node);
    setClass(this.node, 'hidden', false);
  }
}
