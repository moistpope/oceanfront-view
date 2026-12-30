// The set-up guide: a full-screen walkthrough over the 3D view for someone who has just fitted a harness and a comma,
// or who wants to know what the HUD does without one.
//
//   welcome    have a comma, or not
//   nocomma    what works from the car alone, and what a comma adds
//   fit … finish   the comma's set-up, a step at a time
//
// A stock comma can't be reached from here (stock openpilot has no bridge and no SSH), so the guide has the driver
// install the fork from the comma's own set-up screen: it joins the head unit's hotspot and is given SETUP.address as
// its custom software. That address serves comma's installer pointed at SETUP.repo. Once the fork boots, its bridge
// is found on the hotspot and the Comma tab's own connection (comma.js autoConnect) puts the app's key on it; the guide
// watches that happen, offers to install the fork on a comma that already runs another bridge-carrying fork (the Comma
// tab's Install job), and ends with checks: the comma's welcome screens, the car's key, the hotspot counted as mobile
// data, cars without ACC coded (basic cruise), and an Autospeed switch (off unless the driver turns it on).
//
// It opens by itself once, on a screen that has never shown it and has no comma about; Settings → About and the
// Comma tab open it again.
import { api, el, store, save } from './util.js';

/** What gets installed, and the address typed on the comma's set-up screen to install it. */
export const SETUP = {
  repo: 'benkayuk/sunnypilot',
  branch: 'master',
  name: 'sunnypilot for Fisker',
  address: 'fisker.benkayuk.workers.dev',
};
const REPO_URL = `https://github.com/${SETUP.repo}.git`;

const STEPS = [
  ['fit', 'Fit the comma'],
  ['hotspot', 'Turn on the hotspot'],
  ['wifi', 'Put the comma online'],
  ['install', 'Install the software'],
  ['connect', 'Connect'],
  ['finish', 'Finish'],
];
const POLL_MS = 3000;
const FIRST_RUN_MS = 12000;    // after the start: long enough for a comma that is about to be found
const SLOW_FIND_MS = 6 * 60000; // looking this long with nothing found: show what to check

// OceanScape's logo: the sun rising over the sea (camera-view/oceanscape-icon.png)
export const LOGO = `<svg viewBox="0 0 120 120" aria-hidden="true" class="ob-logo">
    <circle cx="60" cy="60" r="58" fill="#0c2d48"/>
    <path d="M40 55 a20 20 0 0 1 40 0 z" fill="#f5a623"/>
    <path d="M60 24 v7 M40 31 l4 5 M80 31 l-4 5" stroke="#f5a623" stroke-width="3.5" stroke-linecap="round"/>
    <path d="M30 60 h60" stroke="#fff" stroke-width="3.5" stroke-linecap="round"/>
    <path d="M32 72 q7 -6 14 0 t14 0 t14 0 t14 0" fill="none" stroke="#7fd3ea" stroke-width="4.5" stroke-linecap="round"/>
    <path d="M32 85 q7 -6 14 0 t14 0 t14 0 t14 0" fill="none" stroke="#3ba9c9" stroke-width="4.5" stroke-linecap="round"/>
  </svg>`;

// Artwork: line drawings in the HUD's colours (currentColor = text, the accent for what matters).
const ART = {
  welcome: LOGO,
  fit: `<svg viewBox="0 0 240 120" aria-hidden="true">
    <path d="M18 30 Q60 14 100 22" class="ob-a-mute"/>
    <rect x="40" y="24" width="34" height="18" rx="5" class="ob-a-dev"/>
    <path d="M57 42 C60 90 150 40 176 78" class="ob-a-line ob-a-dash"/>
    <rect x="160" y="72" width="62" height="34" rx="6" class="ob-a-dev"/>
    <rect x="170" y="80" width="22" height="18" rx="3" class="ob-a-sel"/>
    <path d="M200 84 h14 M200 92 h10" class="ob-a-mute"/>
  </svg>`,
  hotspot: `<svg viewBox="0 0 240 120" aria-hidden="true">
    <rect x="70" y="40" width="100" height="62" rx="10" class="ob-a-dev"/>
    <rect x="78" y="48" width="84" height="46" rx="5" class="ob-a-screen"/>
    <path d="M100 30 a28 28 0 0 1 40 0 M108 22 a40 40 0 0 0 24 0" class="ob-a-line ob-a-pulse" transform="translate(0 0)"/>
    <path d="M92 18 a52 52 0 0 1 56 0" class="ob-a-line ob-a-pulse ob-a-d2"/>
    <circle cx="120" cy="36" r="4" class="ob-a-dot"/>
  </svg>`,
  wifi: `<svg viewBox="0 0 240 120" aria-hidden="true">
    <rect x="62" y="22" width="116" height="80" rx="12" class="ob-a-dev"/>
    <rect x="72" y="32" width="96" height="60" rx="6" class="ob-a-screen"/>
    <rect x="80" y="40" width="80" height="12" rx="4" class="ob-a-sel"/>
    <path d="M86 64 h52 M86 78 h40" class="ob-a-mute"/>
    <path d="M146 46 a6 6 0 0 1 8 0" class="ob-a-line"/>
  </svg>`,
  install: `<svg viewBox="0 0 240 120" aria-hidden="true">
    <rect x="62" y="22" width="116" height="80" rx="12" class="ob-a-dev"/>
    <rect x="72" y="32" width="96" height="60" rx="6" class="ob-a-screen"/>
    <rect x="80" y="42" width="80" height="14" rx="4" class="ob-a-sel"/>
    <path d="M150 45 v8" class="ob-a-line ob-a-blink"/>
    <rect x="80" y="66" width="80" height="16" rx="8" class="ob-a-btn"/>
  </svg>`,
  connect: `<svg viewBox="0 0 240 120" aria-hidden="true">
    <rect x="22" y="38" width="70" height="46" rx="9" class="ob-a-dev"/>
    <rect x="148" y="44" width="70" height="34" rx="9" class="ob-a-dev"/>
    <path d="M96 61 H144" class="ob-a-line ob-a-flow"/>
    <circle cx="120" cy="61" r="5" class="ob-a-dot"/>
  </svg>`,
  finish: `<svg viewBox="0 0 240 120" aria-hidden="true">
    <circle cx="120" cy="60" r="38" class="ob-a-soft" stroke-width="8" fill="none"/>
    <path d="M102 61 l12 12 l24 -26" class="ob-a-line ob-a-draw" stroke-width="6"/>
  </svg>`,
  nocomma: `<svg viewBox="0 0 240 120" aria-hidden="true">
    <path d="M40 86 Q48 58 82 52 L118 46 Q140 40 160 52 L196 66 Q206 72 204 86 Z" class="ob-a-dev"/>
    <circle cx="80" cy="88" r="11" class="ob-a-plug"/><circle cx="176" cy="88" r="11" class="ob-a-plug"/>
    <path d="M30 104 H214" class="ob-a-mute"/>
  </svg>`,
};

// What the HUD has without a comma (the car's IBUS1/IBUS2 through the head unit) and what a comma adds
// (README: the ADAS bus in full, the radar's private bus, openpilot; merge.js COMMA_ONLY and GATEWAY_COPIES).
const WITHOUT = [
  ['Your car in 3D', 'Speed, gear, indicators, lights and doors.'],
  ['Parking sensors', 'The ultrasonic arcs around the car.'],
  ['Map and navigation', 'Roads and lanes, and the next turn from your phone\'s navigation.'],
  ['Energy and music', 'Battery, range, power, and what\'s playing.'],
  ['Car controls', 'Windows, locks, climate, seats, mirrors and lights from the screen.'],
];
const WITH = [
  ['ACC and lane keeping', 'Adaptive cruise, and sunnypilot steering through bends. Press East to engage, hold the wheel to take over.'],
  ['Assists on screen', 'Set speed, gap, speed limits, warnings and the cars ahead.'],
  ['Radar and openpilot', 'Radar tracks for steadier cars further out, and openpilot\'s path and lane lines.'],
  ['More of the car', 'Steering angle, hands-on sensor, brake pressure and pedal: messages the head unit\'s filters drop.'],
  ['The comma\'s camera', 'Its road view with the path drawn on, or its own screen, which you can touch.'],
  ['Drives and bookmarks', 'Mark a moment, send a drive\'s logs, replay a drive in the HUD.'],
  ['Driving settings', 'Takeover strength, lane changes, Autospeed and the car\'s CAN settings.'],
];

export class Onboarding {
  constructor(app) {
    this.app = app;
    this.view = null;           // null = closed
    this.timer = null;
    this.job = null;            // an install the guide started: {id, title, done, code}
    this.answer = null;         // the ACC question, until the comma takes it
    this.busy = false;
    this.root = el('div', { id: 'onboard', class: 'ob hidden', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Set-up guide' });
    document.getElementById('app').append(this.root);
  }

  get comma() { return this.app.ui.comma; }
  get progress() { return store('onboard', {}); }
  remember(patch) { save('onboard', { ...this.progress, ...patch }); }

  /** Once, on a screen that has never shown the guide: not over a comma that's already here, nor while moving. */
  firstRun() {
    if (this.progress.seen) return;
    setTimeout(() => {
      const st = this.comma.status;
      if (this.app.commaConnected || (st && st.device)) { this.remember({ seen: true }); return; }
      if (this.comma.speed() > 1 || this.view) return;
      this.open();
    }, FIRST_RUN_MS);
  }

  open(view) {
    if (this.app.ui.isOpen) this.app.ui.close();
    this.remember({ seen: true });
    this.show(view || this.progress.view || 'welcome');
    this.root.classList.remove('hidden');
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), POLL_MS);
  }

  close() {
    this.view = null;
    this.root.classList.add('hidden');
    this.root.replaceChildren();
    clearInterval(this.timer);
    this.timer = null;
  }

  show(view) {
    if (view !== this.view && (view === 'connect' || view === 'finish')) {
      if (view === 'connect' && !this.searchingSince) this.searchingSince = Date.now();
      this.lookNow();
    }
    this.view = view;
    if (STEPS.some(([k]) => k === view)) this.remember({ view });
    this.render();
  }

  /** Ask the app about the comma now, and again shortly (it is usually found in a second or two). */
  lookNow() {
    if (!this.comma.inApp) return;
    this.comma.call('POST', '/search').catch(() => {});
    [1200, 3500].forEach(ms => setTimeout(() => this.tick(), ms));
  }

  async tick() {
    if (!this.view || !this.comma.inApp) return;
    if (this.view === 'connect' || this.view === 'finish') {
      await this.comma.refreshStatus();
      if (this.comma.sshOk) this.comma.wantInfo(this.view === 'finish' ? 15000 : 30000);
      if (this.job && !this.job.done) {
        try { this.job = await this.comma.call('GET', `/jobs/${this.job.id}?from=999999999`); } catch (e) { /* next time */ }
        if (this.job.done) this.comma.info = null;   // the install changed: read it again
      }
    }
    // only when something shown changed: a new panel would replay its animations
    const key = JSON.stringify([this.view, this.comma.status, this.comma.info, this.job, this.busy, this.answer, this.autoAnswer,
      this.searchingSince && Date.now() - this.searchingSince > SLOW_FIND_MS]);
    if (key !== this.shownKey) { this.shownKey = key; this.render(); }
  }

  // ---- rendering ------------------------------------------------------------------------------------------

  render() {
    if (!this.view) return;
    const step = STEPS.findIndex(([k]) => k === this.view);
    const inSetup = step >= 0;
    const main = el('div.ob-main');
    const body = el('div.ob-body');
    ({ welcome: () => this.welcome(body), nocomma: () => this.noComma(body), fit: () => this.fit(body), hotspot: () => this.hotspot(body),
      wifi: () => this.wifi(body), install: () => this.install(body), connect: () => this.connect(body), finish: () => this.finish(body) })[this.view]();
    if (inSetup) main.append(el('div.ob-count', `Step ${step + 1} of ${STEPS.length}`));
    main.append(el('div.ob-art', { html: ART[this.view] || '' }), body);
    const panel = el('div.ob-panel' + (inSetup ? '.ob-setup' : ''),
      inSetup ? this.rail(step) : null,
      main,
      el('button.ob-close', { 'aria-label': 'Close the guide', onclick: () => this.close() }, '×'));
    const scroll = this.root.querySelector('.ob-main');
    const top = scroll && scroll.dataset.view === this.view ? scroll.scrollTop : 0;
    main.dataset.view = this.view;
    const first = !this.root.firstChild;   // the panel rises in once, when the guide opens; later renders swap it in place
    this.root.replaceChildren(el('div.ob-backdrop' + (first ? '.ob-in' : ''), { onclick: e => { if (e.target === e.currentTarget) this.close(); } }, panel));
    main.scrollTop = top;
  }

  rail(step) {
    return el('nav.ob-rail', { 'aria-label': 'Steps' },
      el('div.ob-brand', el('span.ob-brand-logo', { html: LOGO }), el('span', 'OceanScape', el('small', 'Comma set-up'))),
      STEPS.map(([k, label], i) => el('button.ob-step' + (i === step ? '.on' : i < step ? '.done' : ''), { onclick: () => this.show(k) },
        el('span.ob-num', i < step ? '✓' : String(i + 1)), el('span', label))),
      el('button.ob-link', { onclick: () => this.show('nocomma') }, 'What works without a comma?'));
  }

  nav(back, next, nextLabel = 'Next', { primary = true, disabled = false } = {}) {
    return el('div.ob-nav',
      back ? el('button.btn.ob-back', { onclick: () => this.show(back) }, 'Back') : el('span'),
      next ? el('button.btn' + (primary ? '.primary' : ''), { disabled, onclick: () => (typeof next === 'function' ? next() : this.show(next)) }, nextLabel) : null);
  }

  welcome(b) {
    const st = this.comma.status, here = st && st.device;
    b.append(
      el('h1', 'Welcome to OceanScape'),
      el('p.ob-lead', 'OceanScape runs from your Ocean on its own. Add a comma and it steers too, and the HUD sees a lot more.'),
      here ? el('div.ob-note.ok', `A comma is already connected${this.comma.sshOk ? '' : ' and being set up'}.`) : '',
      el('div.ob-choices',
        el('button.ob-choice.primary', { onclick: () => this.show(here ? 'connect' : 'fit') },
          el('b', here ? 'Check my comma' : 'Set up my comma'), el('small', here ? 'See what it runs and finish its set-up' : 'About 20 minutes, most of it waiting')),
        el('button.ob-choice', { onclick: () => this.show('nocomma') },
          el('b', 'I don\'t have a comma'), el('small', 'See what works now, and what a comma adds'))),
      el('div.ob-nav', el('span'), el('button.btn', { onclick: () => this.close() }, 'Not now')));
  }

  noComma(b) {
    const list = items => el('ul.ob-list', items.map(([t, d]) => el('li', el('b', t), el('small', d))));
    b.append(
      el('h1', 'What you get'),
      el('p.ob-lead', 'Everything on the left works with just this screen. A comma on the windscreen adds the rest.'),
      el('div.ob-compare',
        el('div.ob-col', el('h2', el('span.ob-pill.ok', 'Works now'), 'From your car'), list(WITHOUT)),
        el('div.ob-col.ob-plus', el('h2', el('span.ob-pill', 'With a comma'), 'Adds'), list(WITH))),
      el('p.ob-fine', 'A comma needs a Fisker harness between the car and its front camera. Without one, a few readings stay empty ' +
        'because the head unit\'s CAN filters drop them; the HUD carries on without them.'),
      this.nav('welcome', 'fit', 'I have a comma: set it up', { primary: false }),
      el('div.ob-nav', el('span'), el('button.btn.primary', { onclick: () => this.close() }, 'Done')));
  }

  fit(b) {
    b.append(
      el('h1', 'Fit the comma'),
      el('ol.ob-do',
        el('li', 'Open the boot. On its right-hand side is the car\'s ADAS computer ("Hydra"): fit the harness board to it, as the harness\'s own instructions show.'),
        el('li', 'Run the harness\'s USB-C cable up to the windscreen, mount the comma by the rear-view mirror and plug the cable in. That one cable is all the comma needs.'),
        el('li', 'Wake the car (open a door or press the brake). The comma starts by itself. ', el('span.ob-mute', 'Not while it\'s charging: the car stays asleep then, and so does the comma.'))),
      this.nav('welcome', 'hotspot'));
  }

  hotspot(b) {
    const canOpen = !!(window.WebHudApp && window.WebHudApp.openHotspotSettings);
    b.append(
      el('h1', 'Turn on the hotspot'),
      el('p.ob-lead', 'The comma gets online through this screen\'s mobile data, and OceanScape finds it on the same hotspot.'),
      el('ol.ob-do',
        el('li', 'Open this head unit\'s hotspot settings and switch the hotspot on.'),
        el('li', 'Note its name and password. You\'ll type them on the comma next.')),
      canOpen ? el('div.btns', el('button.btn', { onclick: () => { if (!window.WebHudApp.openHotspotSettings()) this.app.toast('Open the hotspot from the head unit\'s own settings'); } }, 'Open hotspot settings')) : '',
      el('p.ob-fine', 'Leave it on: the comma uses it every drive, and the guide sets the comma to treat it as mobile data so it doesn\'t upload whole drives over it.'),
      this.nav('fit', 'wifi'));
  }

  wifi(b) {
    b.append(
      el('h1', 'Put the comma online'),
      el('ol.ob-do',
        el('li', 'On the comma\'s first screen, carry on until it asks for Wi-Fi.'),
        el('li', 'Pick the head unit\'s hotspot and type its password.'),
        el('li', 'Wait for it to say it\'s connected, then continue.')),
      el('div.ob-note', el('b', 'Comma already set up? '), 'Uninstall what\'s on it first and it restarts into this set-up: on a comma 4, Settings → Software → uninstall; on a comma 3X, Settings → Device → Uninstall. ' +
        'If it already runs a sunnypilot with Web HUD, skip ahead: ', el('button.ob-inline', { onclick: () => this.show('connect') }, 'connect it now'), '.'),
      this.nav('hotspot', 'install'));
  }

  install(b) {
    b.append(
      el('h1', `Install ${SETUP.name}`),
      el('ol.ob-do',
        el('li', 'Choose custom software: on a comma 4, ', el('b', 'slide to install custom software'), '; on a comma 3X, tap ', el('b', 'Custom Software'), '.'),
        el('li', 'Accept the warning.'),
        el('li', 'Type this address, exactly, and confirm:')),
      el('div.ob-url', el('code', SETUP.address)),
      el('p.ob-fine', `It installs ${SETUP.repo} (${SETUP.branch}), the build these Oceans run. The comma downloads it over the hotspot, may update its own system and restart once or twice. That takes a while: let it run.`),
      this.nav('wifi', 'connect', 'It\'s installing'));
  }

  connect(b) {
    const st = this.comma.status, d = st && st.device, ssh = (st && st.ssh) || {}, info = this.comma.info;
    const remote = info && info.git && info.git.remote;
    const ours = !!(remote && remote.toLowerCase().includes(SETUP.repo.toLowerCase()));
    const slow = !d && this.searchingSince && Date.now() - this.searchingSince > SLOW_FIND_MS;
    const row = (state, title, detail) => el('li.ob-check.' + state, el('span.ob-tick'), el('div', el('b', title), detail ? el('small', detail) : null));
    const rows = [
      d ? row('ok', 'Found the comma', `${d.hostname} at ${d.host}`)
        : row('wait', 'Looking for the comma on the hotspot…', 'It shows up once the software has installed and started.'),
      !d ? row('todo', 'Let OceanScape in') : ssh.ok ? row('ok', 'OceanScape is let in', 'Its own key is on the comma')
        : row(ssh.ok === false && !/doesn't accept/.test(ssh.error || '') ? 'bad' : 'wait', 'Letting OceanScape in…', ssh.error || 'Putting the app\'s key on the comma'),
      !ssh.ok ? row('todo', `Running ${SETUP.name}`) : !info ? row('wait', 'Reading what it runs…')
        : ours ? row('ok', `Running ${SETUP.name}`, `${info.git.branch} · ${info.git.commit} · ${info.git.subject || ''}`)
          : row('bad', `It runs ${remote || 'another fork'}`, `Install ${SETUP.name} over it below; the current one is kept as a backup.`),
    ];
    b.append(el('h1', d && ssh.ok && ours ? 'Connected' : 'Connecting'),
      el('p.ob-lead', d ? 'Nearly there.' : 'While it installs, follow the comma\'s own screens: accept the terms and do the short training.'),
      el('ul.ob-checks', rows));
    if (this.job) {
      const j = this.job;
      b.append(el('div.ob-note' + (j.done ? (j.code === 0 ? '.ok' : '.bad') : ''),
        j.done ? (j.code === 0 ? 'Installed. The comma restarts into it.' : 'The install didn\'t finish. Settings → Comma shows its output.')
          : `Installing ${SETUP.name}… this takes several minutes. Settings → Comma shows its output.`));
    } else if (ssh.ok && info && !ours) {
      b.append(el('div.btns', el('button.btn.primary', { disabled: this.busy, onclick: () => this.installOver() }, `Install ${SETUP.name}`)));
    }
    if (slow) {
      b.append(el('div.ob-note', el('b', 'Still not found? '), 'Check the comma\'s Settings → Network: it must be on this head unit\'s hotspot. ' +
        'A comma running stock openpilot or a fork without Web HUD can\'t be found: install ', SETUP.name, ' as in the last step.'));
    }
    b.append(el('div.btns', el('button.btn', { onclick: () => { this.searchingSince = Date.now(); this.lookNow(); this.app.toast('Looking for the comma'); } }, 'Look again')),
      this.nav('install', 'finish', 'Next', { disabled: !(d && ssh.ok) }));
  }

  /** A comma that runs another fork with the bridge: the Comma tab's Install job puts SETUP.repo on it. */
  async installOver() {
    const why = this.comma.busyReason();
    if (why) { this.app.toast(`Not while ${why}`); return; }
    if (!confirm(`Install ${SETUP.name} (${SETUP.repo}, ${SETUP.branch}) on the comma? What it runs now is kept as a backup, and the comma restarts.`)) return;
    this.busy = true;
    this.render();
    try {
      this.job = await this.comma.call('POST', '/jobs', { action: 'install', url: REPO_URL, branch: SETUP.branch, speed: this.comma.speed(), busy: '' });
    } catch (e) {
      this.app.toast(e.message, 5000);
    } finally {
      this.busy = false;
      this.render();
    }
  }

  finish(b) {
    const info = this.comma.info, s = (info && info.setup) || null;
    const row = (state, title, detail, action) => el('li.ob-check.' + state, el('span.ob-tick'), el('div', el('b', title), detail ? el('small', detail) : null, action || null));
    b.append(el('h1', 'Finish'));
    if (!this.comma.sshOk) {
      b.append(el('p.ob-lead', 'The comma isn\'t connected. Go back a step and wait for it.'), this.nav('connect', null));
      return;
    }
    if (!s) {
      b.append(el('p.ob-lead', info ? 'This comma\'s software is too old to check. Update it from Settings → Comma → Updates.' : 'Reading the comma…'), this.nav('connect', null));
      return;
    }
    const rows = [];
    rows.push(s.terms && s.training ? row('ok', 'Welcome screens done')
      : row('todo', 'Finish the comma\'s welcome screens', 'Accept the terms and do the short training on the comma itself.'));
    rows.push(s.secocKey ? row('ok', 'Car key read', 'The comma has your Ocean\'s message key.')
      : row('todo', 'Car key not read yet', 'The comma reads it from the radar the first time it starts with the car awake. If the comma says the key couldn\'t be read, ask on the Fisker channel.'));
    const w = s.wifi;
    if (w) {
      rows.push(w.metered === 'yes' ? row('ok', 'Hotspot counted as mobile data', `${w.name}: drives aren't uploaded over it`)
        : row('todo', 'Hotspot not counted as mobile data', `On ${w.name} the comma would upload drives as it goes (about 190 MB an hour).`,
          el('button.btn.ob-act', { disabled: this.busy, onclick: () => this.setMetered(w.name) }, 'Count it as mobile data')));
    }
    b.append(el('ul.ob-checks', rows));

    const coded = this.answer !== null ? this.answer : !s.basicCruise;
    b.append(el('div.ob-q', el('b', 'Does your Ocean have adaptive cruise (ACC) coded?'),
      el('small', 'Without it, sunnypilot engages from the car\'s basic cruise instead.'),
      this.app.segmented([['yes', 'Yes, ACC'], ['no', 'No, basic cruise']], coded ? 'yes' : 'no', v => this.setCruise(v === 'yes'))));

    // Autospeed: sunnypilot drives the speed through the car's ACC (FiskerAutospeed); off unless the driver turns it on
    const auto = this.autoAnswer !== undefined ? this.autoAnswer : s.autospeed;
    const noAcc = !coded;
    b.append(el('div.ob-q.ob-row', el('div', el('b', 'Autospeed'),
      el('small', noAcc ? 'Needs ACC coded.' : 'sunnypilot sets the speed through the car\'s ACC: it slows for bends, traffic and lights and pulls away by itself. ' +
        'Still being tested: keep your foot ready, and switch it off in Settings → Driving if it misbehaves. Takes effect when the car next starts.')),
      this.app.switch(auto && !noAcc, v => this.setAutospeed(v), noAcc)));

    b.append(el('div.ob-howto', el('b', 'Driving with it'),
      el('ul',
        el('li', 'Press ', el('b', 'East'), ' on the wheel to switch on ACC and steering; press again to hand steering back.'),
        el('li', 'Steer firmly to take over; it takes back once your hands are off.'),
        el('li', 'Right after the car starts, it waits about 30 seconds, then for a stop or a short straight stretch.'))),
      el('div.ob-nav', el('button.btn.ob-back', { onclick: () => this.show('connect') }, 'Back'),
        el('button.btn.primary', { onclick: () => { this.remember({ done: true, view: null }); this.close(); this.app.toast('All set. The Comma tab has everything else.', 3500); } }, 'Done')));
  }

  async setMetered(name) {
    this.busy = true;
    this.render();
    try {
      const cmd = `sudo nmcli connection modify ${shellQuote(name)} connection.metered yes && nmcli -g connection.metered connection show ${shellQuote(name)}`;
      let j = await this.comma.call('POST', '/jobs', { action: 'exec', cmd, speed: this.comma.speed(), busy: this.comma.busyReason() || '' });
      for (let i = 0; i < 20 && !j.done; i++) {
        await new Promise(r => setTimeout(r, 700));
        j = await this.comma.call('GET', `/jobs/${j.id}`);
      }
      this.app.toast(j.code === 0 ? 'Done: drives wait for other Wi-Fi to upload' : 'That didn\'t work. Settings → Comma shows why.', 4000);
      this.comma.info = null;
      this.comma.wantInfo(0);
    } catch (e) {
      this.app.toast(e.message, 5000);
    } finally {
      this.busy = false;
      this.render();
    }
  }

  async setAutospeed(on) {
    this.autoAnswer = on;
    this.render();
    try {
      const p = await api('/api/params');
      if (typeof p.FiskerAutospeed !== 'boolean') { this.app.toast('This comma\'s software has no Autospeed switch'); this.autoAnswer = undefined; this.render(); return; }
      await api('/api/params', { method: 'PUT', body: { FiskerAutospeed: on } });
      this.app.toast(on ? 'Autospeed on from the next car start' : 'Autospeed off', 3000);
    } catch (e) {
      this.autoAnswer = undefined;
      this.render();
      this.app.toast(e.message, 5000);
    }
  }

  async setCruise(coded) {
    this.answer = coded;
    this.render();
    try {
      const p = await api('/api/params');
      if (typeof p.FiskerBasicCruise !== 'boolean') { this.app.toast('This comma\'s software has no basic-cruise switch'); return; }
      await api('/api/params', { method: 'PUT', body: { FiskerBasicCruise: !coded } });
      if (!coded) this.autoAnswer = false;   // ignored with basic cruise (needs ACC coded)
      this.app.toast(coded ? 'Engages from ACC' : 'Engages from basic cruise. It takes effect when the car next starts.', 3500);
    } catch (e) {
      this.app.toast(e.message, 5000);
    }
  }
}

function shellQuote(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; }
