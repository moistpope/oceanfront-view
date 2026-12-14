// The comma's bridge, folded into the car's own view. The car's IBUS1/IBUS2 (through the Android app) are
// the HUD's primary source; when the comma is connected and live, its ticks add what only it has: the ADAS
// bus itself (complete, where Pulse drops a share of the gateway's IBUS2 mirror), the radar's private bus and
// openpilot's services (its lanes, leads, path, alerts). They are fed into the same builder as IBUS, on the
// page's clock, so the world model fuses the radar and openpilot's leads with the car's own data.
//
// Clocks: the bridge stamps its ticks with the comma's monotonic clock; the IBUS frames carry the page's wall
// clock (Date.now()/1000). The offset is the smallest (wall at receipt - tick.now) seen lately -- the tick that
// crossed the link fastest -- relaxed slowly so drift is followed, and taken afresh after a jump (a restarted
// bridge, a new viewer's snapshot).
//
// The ADAS module's own messages (native to the cam side in the IBUS DBC) are taken from the comma's bus 2.
// Its bus 0 is the gateway's ADAS-side vehicle bus: most of its IDs are read from IBUS1/IBUS2 already, but
// the gateway copies there of what Pulse's default CAN filters keep off IBUS (GATEWAY_COPIES) are taken from
// it too. Those copies have the same layout as the IBUS ones (tests/merge.test.js checks the two DBCs).
// While the comma has given a message lately, the IBUS copy of it is dropped, so each message has one source.
import { hexToBytes } from './dbc.js';
import { BUS_CAM, BUS_PT } from './fisker_world.js';
import { BUS_RADAR } from './fisker_radar.js';

export const COMMA_PREFER_S = 0.5;   // an IBUS frame is dropped while the comma gave the same message this recently
const OFFSET_JUMP_S = 2.0;           // a step this large in the clock offset is a restart, not jitter
const OFFSET_RELAX = 0.02;           // per tick, toward a larger offset (the minimum filter's slow leak)
const ACTIVE_S = 1.0;                // the comma counts as merged this long after its last tick

// Gateway copies on the comma's vehicle bus (bus 0) of messages Pulse's default filters drop on IBUS1/IBUS2
// (android/README.md): yaw and ESP, the motors, the airbag unit's seatbelt and occupancy states, the TBOX
// heading, steering, the liftgate and the ADASIS horizon. The rest of the lost list (seats, mirrors, TBOX
// fix quality, battery current, charging times, odometer) isn't on the ADAS bus at all, so a comma can't
// give it either.
export const GATEWAY_COPIES = new Set([
  0x112, 0x113, 0x114, 0x115,     // YRS yaw/accel, ESP
  0x150, 0x151,                   // front and rear motor
  0x159,                          // ACU seatbelt buckles, occupancy, airbag lamp
  0x179,                          // TBOX fused heading
  0x1C2,                          // EPS steering angle, lateral-control state
  0x471,                          // liftgate
  0x250, 0x251, 0x252, 0x255, 0x361,   // ICC ADASIS horizon
  0x059,                          // ACU crash and rollover status
  0x1B8,                          // ESP hold, standstill, ESP mode, ACC/AEB ready
  0x529,                          // the head unit's display settings: temperature and distance units
]);

// Messages only on the ADAS bus, so not in the IBUS DBC at all: the page has them only from the comma's bus 0.
// addCommaOnly() copies their definitions from the world DBC into the car's own decoder.
export const COMMA_ONLY = new Set([
  0x102,                          // VCU driver and coast (regen) torque requests
  0x116,                          // ESP rear wheel speeds
  0x120,                          // ESP master cylinder (brake) pressure, ABS active
  0x125,                          // ESP wheel pulse counters
  0x177, 0x178,                   // TBOX pitch, roll
  0x1BA,                          // VCU accelerator pedal and its rate, total wheel torque
  0x24C,                          // TBOX full GNSS status: satellites, accuracy, DOP, speed, course, time
  0x2A6,                          // 12 V battery sensor flags (low voltage, defect, sulfation)
  0x387,                          // steering wheel hands-on sensor
]);

// What the page takes from the comma's bus 0. While the car's own buses are live, the page asks the bridge for
// only these there (worker.js commaWant): the rest of that bus it reads on IBUS already.
export const COMMA_BUS0 = new Set([...GATEWAY_COPIES, ...COMMA_ONLY]);

/** Copy the COMMA_ONLY messages from the world DBC into the car's own (IBUS) DBC, before its builder is made. */
export function addCommaOnly(ibus, world) {
  for (const addr of COMMA_ONLY) {
    const m = world.messages.get(addr);
    if (m && !ibus.messages.has(addr)) {
      ibus.messages.set(addr, m);
      ibus.byName[m.name] = m;
    }
  }
  return ibus;
}

export class CommaMerge {
  /** local: the car's own StateBuilder (IBUS DBC, the radar's DBC, brand fisker). */
  constructor(local) {
    this.local = local;
    this.offset = null;        // wall - comma clock (s)
    this.seen = new Map();     // addr -> wall time the comma last gave it
    this.lastAt = -1e9;        // wall time of the last merged tick
  }

  reset() {
    this.offset = null;
    this.seen.clear();
    this.lastAt = -1e9;
  }

  /** wall - comma clock, updated with this tick's arrival. */
  clock(tick, wall) {
    const m = wall - tick.now;
    if (this.offset === null || tick.reset || Math.abs(m - this.offset) > OFFSET_JUMP_S || m < this.offset) this.offset = m;
    else this.offset += (m - this.offset) * OFFSET_RELAX;
    return this.offset;
  }

  /** Feed a live bridge tick (see worker.js) into the car's builder; wall = Date.now()/1000 at receipt. */
  feed(tick, wall) {
    const off = this.clock(tick, wall);
    const local = this.local, native = local.world.nativeBus;
    for (const [t, frames] of tick.can || []) {
      const mine = [];
      for (const [addr, src, hex] of frames) {
        if (src === BUS_RADAR) mine.push([addr, hexToBytes(hex), src]);
        else if ((src === BUS_CAM && native.get(addr) === BUS_CAM) || (src === BUS_PT && COMMA_BUS0.has(addr))) {
          mine.push([addr, hexToBytes(hex), src]);
          this.seen.set(addr, wall);
        }
      }
      if (mine.length) local.feedCan(mine, t + off);
    }
    for (const [which, t, data] of tick.op || []) {
      // the one service field on the comma's clock: when the model output radarState's leads came from
      const d = which === 'radarState' && data && data.mdMonoTime ? { ...data, mdMonoTime: data.mdMonoTime + off } : data;
      local.feedService(which, d, t + off);
    }
    local.setBrand('fisker');   // carParams must not switch the car's own decoder off
    this.lastAt = wall;
  }

  /** Whether the comma's data is part of the car's view right now. */
  active(wall) { return wall - this.lastAt < ACTIVE_S; }

  /** Whether the comma gave this message lately (its IBUS copy is dropped then). */
  fromComma(addr, wall) {
    const at = this.seen.get(addr);
    return at !== undefined && wall - at < COMMA_PREFER_S;
  }

  /** IBUS frames ([addr, data, src]) less the copies of messages the comma is giving. */
  filterIbus(frames, wall) {
    if (!this.active(wall)) return frames;
    return frames.filter(f => !this.fromComma(f[0], wall));
  }
}
