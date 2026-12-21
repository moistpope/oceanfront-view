# What the Comma tab can do on the comma (CommaManager.ACTIONS), after prelude.sh. The app sets ACTION and,
# for some, BRANCH, URL (checked by the app: no quotes or spaces), RESTART (1: restart openpilot when done) or
# CMD. The output is streamed back to the page as it comes; the exit code is the job's.

param_put() {
  python3 - "$1" "$2" <<'PY'
import sys
try:
  from openpilot.common.params import Params
except ImportError:
  from common.params import Params
Params().put(sys.argv[1], sys.argv[2])
PY
}

# Waits (up to $1 s, default 30 min) until a reboot can't upset the drive: openpilot not steering or driving the
# speed, and while moving the car's own ACC off too (the reboot hands the ADAS's bus back to the car's wiring, and
# takes it again when openpilot starts: either relay switch could drop the ACC at speed). The same rule as the
# bridge's busy_reason and the Comma tab's busyReason. Nothing to wait for when openpilot isn't onroad.
wait_idle() {
  python3 -u - "${1:-1800}" <<'PY'
import sys, time
try:
  import openpilot.cereal.messaging as messaging
except ImportError:
  import cereal.messaging as messaging
sm = messaging.SubMaster(["carState", "carControl"])
start = time.monotonic()
said = None
while True:
  sm.update(200)
  if not sm.seen["carState"]:
    if time.monotonic() - start > 3:
      sys.exit(0)   # offroad, or openpilot isn't running: nothing is driving
    continue
  cs, cc = sm["carState"], sm["carControl"]
  why = None
  if sm.seen["carControl"] and cc.latActive:
    why = "sunnypilot is steering"
  elif sm.seen["carControl"] and cc.longActive:
    why = "Autospeed is driving the speed"
  elif cs.vEgo > 1.0 and cs.cruiseState.enabled:
    why = "the car's ACC is on"
  if why is None:
    sys.exit(0)
  if why != said:
    print(f"waiting to reboot: {why}", flush=True)
    said = why
  if time.monotonic() - start > float(sys.argv[1]):
    print("gave up waiting: reboot the comma when you're ready", flush=True)
    sys.exit(1)
PY
}

# the app reads this line as the job done: the connection drops as the comma goes down
reboot_now() { wait_idle || exit 1; echo "rebooting the comma"; sync; sudo reboot; }

finish() {   # reboot onto a change to openpilot's code, if asked: the launch script builds it, flashes the panda and updates AGNOS as needed
  if [ "$RESTART" = "1" ]; then reboot_now; else echo "reboot the comma for the change to take effect"; fi
}

case "$ACTION" in
  start) op_start ;;
  stop) op_stop ;;
  restart) op_stop; op_start ;;
  reboot) reboot_now ;;

  # openpilot's own updater (system/updated): SIGUSR1 checks for an update, SIGHUP downloads it; it is installed on
  # the next start of the device, so a download waits for the updater to finish and (RESTART=1) reboots onto it
  update_check|update_download)
    sig=USR1; [ "$ACTION" = update_download ] && sig=HUP
    if pkill -$sig -f 'updated\.updated'; then echo "asked the updater to $([ $sig = USR1 ] && echo check || echo download)"; else echo "the updater isn't running (it runs while openpilot is offroad)"; exit 1; fi
    [ "$ACTION" = update_download ] || exit 0
    for _ in $(seq 1 240); do   # 20 min
      [ "$(cat /data/params/d/UpdateAvailable 2>/dev/null)" = "1" ] && break
      sleep 5
    done
    [ "$(cat /data/params/d/UpdateAvailable 2>/dev/null)" = "1" ] || { echo "the updater hasn't finished a download yet: $(cat /data/params/d/UpdaterState 2>/dev/null)"; exit 1; }
    echo "downloaded: $(cat /data/params/d/UpdaterNewDescription 2>/dev/null)"
    finish ;;

  fetch) git fetch --prune origin && git status -sb | head -1 ;;

  pull)
    git status -sb | head -1
    git pull --ff-only && git submodule update --init --recursive && git log -1 --format='now at %h %s (%cr)' && finish ;;

  branches) git ls-remote --heads "${URL:-origin}" | sed 's#.*refs/heads/##' | sort ;;   # this install's, or URL's

  branch)
    [ -n "$BRANCH" ] || { echo "no branch"; exit 2; }
    git fetch origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH" &&
      git checkout -f -B "$BRANCH" "origin/$BRANCH" &&
      git submodule update --init --recursive -f &&
      param_put UpdaterTargetBranch "$BRANCH" &&
      git log -1 --format="on $BRANCH at %h %s (%cr)" && finish ;;

  # a fork from scratch: cloned beside the current install, which is kept as the backup (one backup: the one before
  # it goes), then swapped in. The device reboots into it (the launch script builds it, or updates AGNOS if it
  # needs another version).
  install)
    [ -n "$URL" ] && [ -n "$BRANCH" ] || { echo "need a repository and a branch"; exit 2; }
    NEW="${OP}_new"
    rm -rf "$NEW"
    echo "cloning $URL ($BRANCH)"
    git clone --progress --depth 1 --recurse-submodules --shallow-submodules -b "$BRANCH" "$URL" "$NEW" || { rm -rf "$NEW"; echo "clone failed; nothing changed"; exit 1; }
    wait_idle || { rm -rf "$NEW"; exit 1; }
    op_stop
    rm -rf "$BACKUP"
    mv "$OP" "$BACKUP" && mv "$NEW" "$OP" || { echo "swap failed"; [ -d "$OP" ] || mv "$BACKUP" "$OP"; op_start; exit 1; }
    cd "$OP" && param_put UpdaterTargetBranch "$BRANCH"
    echo "installed $URL $BRANCH; the previous install is kept at $BACKUP"
    if [ "$RESTART" = "1" ]; then echo "rebooting the comma"; sync; sudo reboot; else op_start; fi ;;

  restore)
    [ -d "$BACKUP/.git" ] || { echo "no backup at $BACKUP"; exit 1; }
    wait_idle || exit 1
    op_stop
    mv "$OP" "$OP.swap" && mv "$BACKUP" "$OP" && mv "$OP.swap" "$BACKUP" || { echo "swap failed"; exit 1; }
    cd "$OP" && git log -1 --format="restored $(git rev-parse --abbrev-ref HEAD) at %h %s"
    if [ "$RESTART" = "1" ]; then echo "rebooting the comma"; sync; sudo reboot; else op_start; fi ;;

  # the panda's firmware, as panda/board/flash.py builds it; flashing needs pandad (openpilot) out of the way
  panda_build) scons -C "$OP/panda" -j"$(nproc)" "$OP/panda/board" ;;
  panda_flash|panda_recover)
    script=flash.py; [ "$ACTION" = panda_recover ] && script=recover.py
    op_stop
    (cd "$OP/panda/board" && python3 "$script"); rc=$?
    op_start
    exit $rc ;;

  exec) bash -c "$CMD" ;;
  *) echo "unknown action $ACTION"; exit 2 ;;
esac
