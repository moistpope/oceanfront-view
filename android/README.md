# Oceanscape on the car's screen

An Android app that shows the [HUD page](../README.md) full screen on the car's own screen (Pulse,
the add-on board). The page and everything it needs (its scripts, three.js, the car model, the DBCs)
ship inside the APK and are served by the app itself, so the HUD is up the moment the app starts. Its
driving data comes from the car's own buses: the app reads IBUS1 and IBUS2 and the page decodes them
(the gateway mirrors the ADAS bus onto IBUS2). The comma is optional. Pulse runs the Wi-Fi hotspot it
joins; the app finds it there by itself (a browser there can't resolve `sunnypilot.local`) and relays
its API and its 20 Hz stream to the page, which merges its ADAS bus, radar and openpilot into the car's
view, and the app manages it over SSH (*Managing the comma* below). Nothing on screen waits for it or
says it's missing: no connecting card, no reconnecting pill, just a *comma* chip while it's there. The
CAN settings, driving settings and playback say they need it. A foreground service (`HudService`)
keeps the process -- the CAN reader, the link and the local server -- alive while the HUD isn't on
screen.

## How it finds the comma

Every 1.5 s while searching, all of these are asked for `/api/status` (port 8088) at once. The first
to answer as the HUD server (a 200 with its `version`, `hostname`, `urls`) wins:

1. an address set by hand (back → *Device address…*), and the last one that worked;
2. every host in the ARP table. The comma is listed as soon as it gets a DHCP lease. Apps can't read
   `/proc/net/arp` on Android 10+, so it's read through one long-lived `su` shell: grant it once on
   the rooted head unit. Without root this step is skipped and the sweep does the work;
3. hosts an earlier sweep found up but not serving port 8088 yet: a comma that has joined the hotspot
   while openpilot is still starting. These are polled until it answers.

Then every private IPv4 network the head unit is on is swept: Wi-Fi interfaces (the hotspot) first,
networks bigger than /22 narrowed to the /22 around the head unit. All connects to port 8088 go out
at once (non-blocking), so a /24 takes about a second. Sweeps repeat 2, 3, 5, 8, then every 10 s
while nothing answers, and right away when the head unit joins or leaves a network (Android can pick
a new hotspot subnet each time the hotspot starts).

## Staying connected

The page is served by the app at `http://127.0.0.1:18088` (`LocalServer`): its files from the APK's
assets (`assets/www/`, copied in from the repo at build time), and `/api/...`, the `/ws` stream, the comma's `/screen` and the camera view's `/video`
relayed to the comma byte for byte (HTTP and the WebSocket alike). So:

- the page's origin never changes, and its settings (kept in `localStorage`, per origin) survive the
  comma getting a new address;
- when the comma moves, the relay switches under the loaded page, which only reconnects its WebSocket;
- the relay sees the 20 Hz stream, so a healthy link costs no extra requests. When the stream stops,
  the app polls `/api/status`. Three misses in a row (about 9 s after a silent Wi-Fi drop) count as
  lost, and searching starts again with the last address first;
- the page drops a socket that has been silent for 6 s (a Wi-Fi drop can leave it half open) and
  reconnects. When the app finds the device again it tells the page (`webhud:reconnect`) to skip its
  retry backoff;
- a page that failed to load is reloaded with backoff, and a crashed WebView renderer is replaced;
- with the screen off or another app in front the app lets go of the comma, so `webhud` stops reading
  the bus, and reconnects when the HUD is shown again (the CAN reader and the server carry on).

None of this shows: the page's *comma* chip is there while the comma is and goes when it goes. Back
opens a menu: reload, look for the comma again, set its address, close.

The screen stays on and the system bars are hidden. Rotation keeps the page. The page's *auto* theme
follows the car's day/night mode.

## Loading fast

Nothing crosses Wi-Fi to start: the page, its scripts, three.js, the ~25 MB car model and the DBCs
are in the APK (`build.gradle.kts` copies them from `static/`, `third_party/` and `dbc/` at the top of
the checkout into the assets at build time, stored uncompressed so the server streams them from a file
descriptor). Each file carries an `ETag` that changes with every install, and the WebView's cache
checks it with a `304` in between. The service worker a plain browser uses (`static/sw.js`) is not
registered in the app, and one left by an earlier version is unregistered.

The page also tells the app its theme setting (`window.WebHudApp.setTheme`). With *Day* or *Night*
picked in the HUD, the app starts in that mode next time: its window, the WebView behind the page
and the starting card. So it no longer flashes the car's mode before the page loads. *Auto* keeps
following the car. The page sets its own theme before its first paint.

## Music and navigation

The HUD shows what the head unit is playing (a card at the bottom, with previous, play/pause and next)
and its navigation's next turn (a card at the top, and an arrow on the road once the turn is near).
The app gets them as a notification listener (`HudListener`), which Android lets see other apps'
media sessions and notifications:

- **Media:** every active media session is followed, and the card shows the one playing, else the most
  recent: title, artist, album, art, position and length. Its buttons go to that session's controls.
- **Navigation:** the notification in the *navigation* category, or an ongoing one from a known
  navigation app (Google Maps, Waze, HERE, Sygic, OsmAnd, MapQuest, Organic Maps, ABRP). ABRP's counts
  only while it gives a distance, as it keeps a notification up while it isn't guiding too (planning,
  live data). With two apps guiding at once, the most recently updated shows, and the other when it goes.
  Its words go to the page as they are (title, text, sub text, text lines), and the page reads the distance, the maneuver and the street
  from them, along with the maneuver's picture (Google Maps draws it as the large icon). So the reading
  can be fixed by updating openpilot, without reinstalling the app.

Notification access is turned on at start through the root shell (`cmd notification allow_listener`,
for the Android user the app runs as). Without root, turn it on once by hand:

```
adb shell cmd notification allow_listener ai.sunnypilot.webhud/ai.sunnypilot.webhud.HudListener 10
```

(`10` is the user on Android Automotive; `0` on a phone.) The page asks for everything when it loads
(`window.WebHudApp.infotainment()`), then gets each change as a `webhud:media` or `webhud:nav` event;
album art and the turn's picture go along only when they change. Not tested on the car's head unit yet:
which app gives the turns there (the built-in navigation, or Android Auto / CarPlay from the phone) is
unknown. `adb logcat -s WebHud` lists every notification's app and category (not its words), and the
navigation ones in full at debug level, so it shows which app to add if none of these is it.

## The car's own buses

Pulse (the add-on SBC the app runs on) has two MCP251x CAN controllers wired to the car: `can1` =
IBUS1, `can2` = IBUS2, both 500 kbit/s. The gateway broadcasts the body, climate, powertrain and
battery status there all the time, and mirrors the ADAS bus onto IBUS2 for the head unit. The app
reads the messages listed in `CanIds.kt` (generated from the matrices by `tools/gen_ibus.py`,
with the page's `ibus_tables.js` and the IBUS DBC) and forwards every frame to the page: the car-state
read-out decodes the body messages (`static/js/carstate.js`), the world-model worker decodes the ADAS
mirror, so the HUD runs from the car alone when the comma is away (see the [main README](../README.md)).

**Sending.** The page can send the head unit's own control messages (windows, lock, liftgate, sunroof,
mirrors, lamps, climate, seat heat and moves, the locking settings) through `window.WebHudApp.canSend`.
Only the IDs in `CanIds.TX` go out, and that allowlist is enforced twice: in `CanBridge.send` and in the
helper, which only opens a transmit socket for the IDs it was given on its command line. A frame is
refused when the bus is silent (the car asleep, or the link down) or past 60 frames a second. Silent
means no frame on that bus has changed for 3 s: the helper's once-a-second repeats of an unchanged frame
(below) go on after the bus falls quiet, so they don't count, while an awake bus always has something
changing, since most messages carry an alive counter or a checksum. Every frame sent is logged (`adb
logcat -s WebHud`, `CAN send`, and the helper's `tx ... ok`). The head unit's cyclic state messages
(drive mode and charging, units and brightness, ambient light and California Mode) are never sent: the
head unit would send its own values right back, and some carry an E2E counter. Nor are the audio
messages, whose one frame carries every volume and the mute. What the app sends never loops back into
what it reads.

The reading and sending are done by a bundled helper, `libcanbridge.so` (`canbridge/main.go`): a plain
executable shipped as a `.so` so Android installs it into the app's `nativeLibraryDir`, the one directory
an app may exec from (`android:extractNativeLibs="true"`, `useLegacyPackaging`). It needs no root: an app
can open CAN sockets here, the same way Pulse's own app does. It forwards a frame at once when its
payload changes and repeats every ID's current frame once a second, so the page can tell a steady value
(climate, seat heat, a window's position) from a silent bus. Frames to send come to it on stdin, one
per line, and it answers each on stdout. The page asks for the current state when it loads
(`window.WebHudApp.canState()`), then gets frames as `webhud:can` events, ~15 Hz batches.

Pulse's own app reloads the CAN driver now and then (`rmmod`, `insmod mcp251x.ko`: on its start, for
one), which deletes `can1` and `can2` and makes new ones. A socket bound to the old interface never
reads again, so the helper ends when a read fails (the reason goes to the log, `CAN helper: read can1:
...`), and the app starts a new one on the new interfaces, after a second for a helper that had been
running a while. An interface that is only down keeps its sockets, so that's waited out (`network is
down: waiting for it`) while the other bus reads on. Don't take `can1` or `can2` down by hand to test
this: Pulse's mcp251x driver can't bring a chip back up after `ip link set ... down` ("didn't enter in
config mode"); only a driver reload does (the Pulse app's *Reload CAN bus*).

Rebuild the helper (needs only the Go toolchain) with `canbridge/build.sh`. `adb logcat -s WebHud`
shows `CAN helper: ready` and `CAN frames flowing` when it's up.

Pulse's CAN driver (an out-of-tree mcp251x) has hardware acceptance filters on each chip, set from its
module parameters (`/sys/module/mcp251x/parameters/rxb_*`). They are Pulse's to set: the app leaves them
alone, since Pulse blocks apps that change them. Its defaults pass only parts of the ID range (IBUS1
roughly 0x200–0x3FF and 0x500–0x7FF, IBUS2 0x200–0x23F, 0x300–0x37F, 0x500–0x53F, 0x580–0x5BF), so some
of the IDs in `CanIds.RX` never arrive, and what reads them stays empty or falls back:

- IBUS1: the yaw rate (0x112) and the TBOX heading (0x179). Without a comma the map's pose runs on the
  wheel speed (0x318) and turns with the GPS course from the TBOX fixes (0x526 on IBUS2, which do
  arrive), so the map turns a little after the car does (`pose.js`, `Q_YAW_NOGYRO`); with a comma its
  `carState` yaw rate is used, as before. Also the steering angle (0x1C2), the other yaw-sensor and ESP
  messages (0x113–0x115, 0x1B8), the motors (0x150, 0x151), the airbag unit's seatbelt and occupancy
  states (0x159), the TBOX's other messages (0x46B–0x473,
  0x4F9: its fixes are then taken as good, with the default accuracy), the liftgate position (0x471) and
  the seat and mirror positions (0x4F3, 0x4F5).
- IBUS2: the battery current and pack voltage (0xE9: the power still shows, from 0x554), the charging
  times (0x630, 0x634), the odometer (0x641), the ADASIS road-ahead messages (0x250–0x255: no nav turns
  or road data from the head unit's map) and the parking-assist slots and status (0x117, 0x118, 0x1C0,
  0x2C7–0x2EA; with a comma those come from the ADAS bus instead).

With a comma connected, the gateway's copies on the ADAS bus fill most of this back in
(`merge.js` `GATEWAY_COPIES`): the yaw, ESP and motor messages, the seatbelt states, the TBOX
heading, the steering angle, the liftgate and the ADASIS messages, and (from the ADAS module itself) the parking-assist slots
and status. The seats and mirrors, the TBOX's fix quality, the battery current, the charging times and
the odometer aren't on the ADAS bus, so they stay empty with a comma too. A comma also gives some
messages that are on the ADAS bus only (`COMMA_ONLY`): brake pressure, rear wheel speeds and pulse counts,
torque requests, accelerator pedal, the TBOX's full GNSS status and its pitch and roll, the 12 V battery
sensor and the steering wheel's hands-on sensor.

The helper's own `CAN_RAW` filters (`canbridge/main.go`) are per socket, on its own sockets only: they
keep the IDs the app doesn't read from reaching it and change nothing in the driver or for other apps.
The Signals tab's link check (`canDiag`) only reads the driver's parameters, to show what they are.

Pulse drops a large share of received frames (about half on IBUS1, two-thirds on IBUS2): both CAN
controllers share one SPI bus and every interrupt lands on CPU 0. Status messages repeat, so the
read-out still settles; it just lags. Reducing the loss (RT priority on the `mcp251x`/SPI IRQ threads,
or the SoC's own CAN controller) would help this and Pulse's own app.

## Managing the comma

The page's *Comma* tab talks to `CommaManager` at `/app/comma/...` on the local server, with a token it
gets from `window.WebHudApp.appToken()` (the server is on loopback, which other apps can reach too).

- **The key** (`SshKey`): ECDSA P-256, made in the Android Keystore under `comma-ssh`; JSch signs with it
  there through a custom `Identity` (`SshWire` has the SSH encodings). *Authorize* posts its OpenSSH line to
  the bridge's `/api/ssh/authorize`, which adds it to `GithubSshKeys` and sets `SshEnabled`; deleting the key
  takes it off the comma first.
- **SSH** (`CommaSsh`, [JSch](https://github.com/mwiede/jsch)): one session as `comma@<the comma>:22`, kept
  open and shared, a command per exec channel. The host key is pinned on first use; another one is refused
  (*Trust the new host key* in the tab after a reflash).
- **Scripts** (`app/src/main/assets/comma/`): `prelude.sh` (paths, the venv's python, how openpilot stops and
  starts), then `actions.sh` (the jobs), `info.py` (processes, device, install, updater) or `routes.py`.
  Each runs as `bash -c` so nothing in it reads the rest from stdin. Jobs run on the app and keep their last
  512 kB of output; the page follows them by offset. Start, stop, restart, reboot, pull, branch, install,
  restore, the panda and commands are refused while the car moves (the bridge's `/api/status`, or the speed
  the page sends).

`adb logcat -s WebHud` logs each job's title (`comma job N: ...`).

## Build and install

Needs JDK 17+ and the Android SDK (`ANDROID_HOME`, or `sdk.dir` in `local.properties`).

```
cd android
./gradlew assembleRelease        # app/build/outputs/apk/release/app-release.apk, ~28 MB (the page and the car model are in it)
./gradlew testDebugUnitTest      # JVM tests: subnet math, ARP parsing, status probe, sweep, relay, app API, SSH encodings, updates
adb install -r app/build/outputs/apk/release/app-release.apk
```

Release builds are signed with the debug key, since the app is sideloaded, not published.
A built APK is attached to each release on GitHub (https://github.com/moistpope/oceanfront-view/releases).

The APK must be rebuilt for a change to the page (its files are copied in at build time); `serve.py` at
the top of the checkout serves the same files to a plain browser.

On Android Automotive, an app that isn't *distraction optimized* is blocked while driving. The
activity declares `distractionOptimized`, but on user builds the car service only honors that for
system apps or apps from an allowlisted store. If the HUD is blocked when the car moves, install it
as a system app on the rooted head unit (e.g. under `/system/priv-app`).

## Updating itself

The car menu's *Software* sheet shows the app's version and checks the repository's latest GitHub
release (`AppUpdater`, at `/app/update`; drafts and pre-releases aren't offered) when it opens, at
most every 30 minutes, or on *Check for updates*. A release is an update when its tag (`v1.2`) is a
higher version than the installed `versionName`, and it has an `.apk` attached. *Install* downloads
it and checks it before installing: its size and the SHA-256 GitHub keeps for the asset, its package,
that it isn't an older `versionCode`, and that it is signed with the same key as the installed app.
With root, `pm install` replaces the app silently and starts it again; without, Android's installer
asks on screen (the first time, to allow this app to install apps). The HUD restarts either way, so
installing is refused while the car moves.

The repository is `updateRepo` in `gradle.properties` (`owner/name`): a fork that publishes its own
releases changes that one line, and its builds update from its releases. The build puts it in
`BuildConfig.UPDATE_REPO` and in the manifest's `update_repo` meta-data.

### Updates from another app

Another app on the head unit can update Oceanscape with an APK it downloaded itself (for example from a
phone app that downloads the release over the phone's own data and hands it to the head unit).
It reads the repository from the manifest's `update_repo` meta-data, downloads that repository's latest
release's `.apk`, and talks to `UpdateReceiver` with broadcasts to this package, each answered with a
broadcast to its `reply_package`:

| In | Extras | Answer |
|---|---|---|
| `<applicationId>.action.UPDATE_INFO` | `reply_package`, `request_id` (optional) | `.action.UPDATE_INFO_REPLY`: `build` (versionCode), `version` (versionName), `channel` (`stable`), `repo`, `asset` (`*.apk`), `manifest_url` (GitHub's latest-release API), `enabled`, `request_id`. No network. |
| `<applicationId>.action.INSTALL` | `apk_path`, `sha256`, `reply_package`, `request_id` | `.action.UPDATE_RESULT`: `status`, `reason`, `request_id`, `installed_build` |

`status` is `started`, `not_now` (another update is running) or `failed` at
once, then `done` (with the new `versionCode` in `installed_build`) or `failed`. `done` is sent by the
install's root shell after the app restarted. `apk_path` is a plain absolute path (`/data/local/tmp/…`);
the APK is copied into the app's own storage (by root when the app can't read it), its SHA-256 checked
against `sha256`, then the same
checks as the Software sheet's updates (this package, the same signing key, not an older
`versionCode`) before `pm install`. Root only. There is no speed check here: the asking app decides when
to hand an update over.

```
adb shell am broadcast -a ai.sunnypilot.webhud.action.UPDATE_INFO -p ai.sunnypilot.webhud --es reply_package com.example.asker
```

### Cutting a release

**Every release must bump the version**, or the cars never see it as an update (or keep offering the
same one after installing it): `versionName` in `app/build.gradle.kts` to the release's version (the
tag is `v<versionName>`), and `versionCode` up by one. `tools/release.sh` does that and the rest:

```
tools/release.sh                 # 1.0 -> 1.1: bump, run the tests, build, commit "Oceanscape v1.1", tag v1.1
tools/release.sh patch           # 1.1 -> 1.1.1 (or major, or a version: tools/release.sh 2.0)
tools/release.sh --publish       # ...then push the commit and the tag and create the GitHub release with the APK (gh)
```

Or let GitHub do all of it, so it doesn't matter who cuts the release or on which machine: *Actions →
Release → Run workflow* on master, with the bump (`patch`, `minor`, `major` or a version), runs
`tools/release.sh <bump> --publish` there (`.github/workflows/release.yml`), the commit in the name of
whoever ran it. Pushing a `v*` tag (from `tools/release.sh` without `--publish`) builds and publishes
that tag the same way, after checking the tag matches `versionName`. Both sign with the cars' key from
the repository secret `RELEASE_KEYSTORE_BASE64` (the base64 of that `debug.keystore`:
`base64 -i ~/.android/debug.keystore | pbcopy` on the Mac that has it) and refuse to publish an APK
whose signer isn't `SIGNER`.

It wants a clean checkout, puts the version back if the tests or the build fail, and names the APK
`app/build/outputs/apk/release/oceanscape-v<version>.apk`. Without `--publish` it prints the
push and `gh release create` commands to run.

Build releases with the same debug key as the APKs already on cars (the `~/.android/debug.keystore`
of the machine that built them): Android won't install an APK signed by another key over the app, and
the app says so instead of trying. The script checks the APK's signer against that key's SHA-256
(`SIGNER` in the script) and stops before committing if it differs.

## Debugging

`adb logcat -s WebHud` shows how the comma was found, sweeps (debug level), losses and reloads, and
the media session and navigation notification the HUD is showing. The
WebView can be inspected from `chrome://inspect` on a computer with adb access to the head unit.

## UK traffic and camera speed signs

In Display → General, select **Traffic side → Left (UK)** and
**Camera speed-sign units → mph**. Traffic side controls placement on two-way
map roads and the side used for camera signs. Camera speed-sign units describe
the incoming camera number; Speed units independently select its display units.
For example, a UK 30 sign stays 30 with an mph display, or becomes 48 with a
km/h display. Follow car uses the original CAN unit flag. These overrides are
saved on the device and must be changed when the road/sign conventions change.

These changes have automated JavaScript coverage; car hardware validation is
still required.
