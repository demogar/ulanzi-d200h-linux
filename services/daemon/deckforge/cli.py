from __future__ import annotations
import argparse
import errno
import json
import sys
import time
import os
import subprocess
import tempfile
import webbrowser
import signal
from pathlib import Path
from . import build_id
from .device import capture_profile, doctor, discover
from .daemon import control_nodes, daemon_status, read_events, run_action, run_forever
from .keyboard import keyboard_nodes, read_key_events
from .processes import api_status, die_with_parent, find_processes, pid_alive, port_in_use, terminate
from .store import DATA_HOME, ProfileStore
from .transport import HidTransport

SLOTS = [f"{r}_{c}" for r in range(3) for c in range(5) if not (r == 2 and c > 2)]
# systemd user unit that starts `deckforge serve` with the graphical session
# (scripts/enable-autostart.sh). The daemon-only unit is from older installs.
SERVICE = "deckforge.service"
LEGACY_SERVICE = "deckforge-daemon.service"

def main():
    parser = argparse.ArgumentParser(prog="deckforge", description="Manage the Ulanzi D200H on Linux")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("doctor", help="read-only local diagnostics")
    sub.add_parser("devices", help="list USB devices and HID interfaces")
    listen = sub.add_parser("listen", help="capture events in read-only mode")
    listen.add_argument("--seconds", type=int, default=0, help="stop after N seconds; 0 runs until Ctrl+C")
    listen_mode = listen.add_mutually_exclusive_group()
    listen_mode.add_argument("--raw", action="store_true", help="show raw HID reports in hex for protocol debugging")
    listen_mode.add_argument("--keyboard", action="store_true", help="capture events from the D200H keyboard interface")
    listen.add_argument("--grab", action="store_true", help="temporarily grab the D200H keyboard so its shortcuts do not reach apps; only with --keyboard")
    diagnose = sub.add_parser("diagnose", help="create a diagnostics report")
    diagnose.add_argument("--export", nargs="?", const="deckforge-diagnose.json", help="JSON export path")
    daemon = sub.add_parser("daemon", help="run profile actions on physical key events")
    daemon.add_argument("--intercept-keyboard", action="store_true", default=None, help="force keyboard macro capture (automatic mode is recommended)")
    daemon.add_argument("--parent-pid", type=int, default=None, help=argparse.SUPPRESS)
    sub.add_parser("serve", help="start the editor, local API and action daemon")
    sub.add_parser("app", help="open the editor and start the local action daemon")
    sub.add_parser("stop", help="stop only the current user's DeckForge processes")
    sub.add_parser("restart", help="stop old instances and start the editor, API and daemon with the current code "
                                   "(through the systemd service if autostart is enabled)")
    sub.add_parser("status", help="show device, capture, shortcut backend and last action")
    logs = sub.add_parser("logs", help="show the DeckForge event log")
    logs.add_argument("-n", "--lines", type=int, default=30, help="number of recent events")
    logs.add_argument("-f", "--follow", action="store_true", help="follow new events until Ctrl+C")
    online = sub.add_parser("online", help="allow or block the online editor (ulanzi-d200h-linux.vercel.app) on this computer")
    online.add_argument("state", nargs="?", choices=["on", "off", "status"], default="status")
    trigger = sub.add_parser("trigger", help="run the saved action of a position without the device (software test)")
    trigger.add_argument("slot", choices=SLOTS, help="position as row_column, for example 0_0")
    args = parser.parse_args()
    if args.command == "listen" and args.grab and not args.keyboard:
        parser.error("--grab requires --keyboard")
    if args.command == "devices":
        print(json.dumps(discover(), ensure_ascii=False, indent=2)); return
    if args.command == "doctor":
        report = doctor(); print(json.dumps(report, ensure_ascii=False, indent=2))
        if report["device_found"] and not report["control_accessible"]: return 2
        return 0
    if args.command == "diagnose":
        report = doctor(); rendered = json.dumps(report, ensure_ascii=False, indent=2)
        if args.export:
            serials = [d.get("serial") for d in report.get("devices", []) if d.get("serial")]
            for serial in serials: rendered = rendered.replace(serial, "[REDACTED]")
            for d in report.get("devices", []): d["serial"] = "[REDACTED]" if d.get("serial") else None
            rendered = json.dumps(report, ensure_ascii=False, indent=2)
            path = Path(args.export).expanduser(); path.parent.mkdir(parents=True, exist_ok=True)
            fd, temp_name = tempfile.mkstemp(prefix=".deckforge-report-", dir=path.parent)
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as report_file:
                    report_file.write(rendered + "\n")
                os.chmod(temp_name, 0o600)
                os.replace(temp_name, path)
            finally:
                if os.path.exists(temp_name): os.unlink(temp_name)
            print(f"Report saved to {path}")
        else: print(rendered)
        return 0
    if args.command == "listen":
        nodes = [n for n in (keyboard_nodes() if args.keyboard else control_nodes()) if n["readable"]]
        if not nodes:
            interface = "keyboard" if args.keyboard else "HID control"
            print(f"The D200H {interface} interface is not readable. Check the udev rule and reconnect the device.", file=sys.stderr); return 2
        if args.keyboard and daemon_status()["running"]:
            print("Warning: the DeckForge daemon is running and grabs the D200H keyboard; this capture will not receive keys. Run `deckforge stop` first.", file=sys.stderr)
        end = time.monotonic() + args.seconds if args.seconds else None
        label = "keyboard" if args.keyboard else "HID control"
        grab_note = " (temporarily grabbed)" if args.grab else ""
        print(f"Read-only capture of the {label} interface{grab_note} on {nodes[0]['path']}; Ctrl+C to stop.", flush=True)
        if args.grab:
            print("D200H shortcuts will not reach apps while this capture is open. Ctrl+C on the main keyboard stops it and releases the device.", flush=True)
        try:
            stop = (lambda: time.monotonic() >= end) if end else None
            if args.keyboard:
                for event in read_key_events(nodes[0]["path"], stop, grab=args.grab):
                    print(json.dumps(event, ensure_ascii=False), flush=True)
            elif args.raw:
                for report in HidTransport(nodes[0]["path"]).read_reports(stop):
                    print(json.dumps({"length": len(report), "raw_hex": report.hex()}), flush=True)
            else:
                for event in read_events(nodes[0]["path"], stop):
                    print(json.dumps(event, ensure_ascii=False), flush=True)
        except KeyboardInterrupt: pass
        except OSError as exc:
            if exc.errno == errno.EBUSY:
                print("Another process already grabbed the D200H keyboard (probably the DeckForge daemon). Run `deckforge stop` and try again.", file=sys.stderr)
                return 2
            raise
        return 0
    if args.command == "daemon":
        try:
            run_forever(ProfileStore(), intercept_keyboard=args.intercept_keyboard, parent_pid=args.parent_pid)
        except RuntimeError as exc:
            print(str(exc), file=sys.stderr); return 2
        return 0
    if args.command == "stop":
        return _stop()
    if args.command == "restart":
        if _stop() != 0:
            return 1
        if _service_enabled():
            return _start_service()
        return _serve(open_browser=False)
    if args.command in {"serve", "app"}:
        return _serve(open_browser=args.command == "app")
    if args.command == "status":
        from .status import collect_status
        report = collect_status(ProfileStore(), events=5)
        report.pop("devices", None)
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0
    if args.command == "logs":
        return _logs(args.lines, args.follow)
    if args.command == "online":
        store = ProfileStore()
        if args.state != "status":
            store.save_settings({"online_editor": args.state == "on"})
        from .api import HOSTED_ORIGINS
        sites = ", ".join(sorted(HOSTED_ORIGINS))
        if store.settings()["online_editor"]:
            print(f"Online editor ALLOWED: {sites} can configure this computer's D200H through the local API "
                  "(127.0.0.1:8765). To block it: deckforge online off")
        else:
            print(f"Online editor BLOCKED: {sites} can only see that DeckForge is installed. To allow it: deckforge online on")
        return 0
    if args.command == "trigger":
        store = ProfileStore()
        ok, message = run_action(store, args.slot, "test via `deckforge trigger`")
        print(("OK: " if ok else "FAILED: ") + message)
        return 0 if ok else 1


def _systemctl(*args: str, timeout: float = 10) -> subprocess.CompletedProcess | None:
    try:
        return subprocess.run(["systemctl", "--user", *args], stdin=subprocess.DEVNULL, capture_output=True,
                              text=True, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return None


def _service_enabled() -> bool:
    result = _systemctl("is-enabled", SERVICE, timeout=5)
    return result is not None and result.stdout.strip() == "enabled"


def _start_service() -> int:
    """Start `deckforge serve` under systemd, so it outlives this terminal."""
    result = _systemctl("start", SERVICE, timeout=30)
    if result is None or result.returncode != 0:
        detail = (result.stderr.strip() if result is not None else "") or "systemctl unavailable"
        print(f"Could not start {SERVICE}: {detail}", file=sys.stderr)
        return 1
    deadline = time.monotonic() + 20
    running = None
    while time.monotonic() < deadline:
        running = api_status()
        if running is not None:
            break
        active = _systemctl("is-active", SERVICE, timeout=5)
        if active is not None and active.stdout.strip() == "failed":
            break
        time.sleep(.25)
    if running is None:
        print(f"{SERVICE} did not answer on 127.0.0.1:8765. See `journalctl --user -u {SERVICE} -n 40`.", file=sys.stderr)
        return 1
    if running.get("build") != build_id():
        print(f"Warning: the service runs another DeckForge install (build {running.get('build') or 'unknown'}). "
              "Run ./scripts/enable-autostart.sh in this project to point it at this code.", file=sys.stderr)
    print(f"DeckForge started by systemd ({SERVICE}); it starts again on every login.\n"
          "Editor: http://127.0.0.1:8765 · events: `deckforge logs -f` · "
          f"server: `journalctl --user -u {SERVICE} -f`", flush=True)
    return 0


def _stop() -> int:
    """Stop every DeckForge process of this user and verify nothing is left."""
    # Through systemd first: a killed service would otherwise be restarted.
    for unit in (SERVICE, LEGACY_SERVICE):
        _systemctl("stop", unit)
    processes = find_processes()
    for item in processes:
        print(f"Stopping PID {item['pid']} (deckforge {item['role']})", flush=True)
    result = terminate([item["pid"] for item in processes])
    for pid in result["killed"]:
        print(f"PID {pid} did not answer SIGTERM within 5 s and was killed with SIGKILL.", flush=True)
    problems = []
    if result["remaining"]:
        problems.append(f"PID(s) still running: {', '.join(map(str, result['remaining']))}")
    if daemon_status()["running"]:
        problems.append("the daemon lock is still held")
    deadline = time.monotonic() + 2
    while port_in_use() and time.monotonic() < deadline:
        time.sleep(.1)
    if port_in_use():
        problems.append("port 127.0.0.1:8765 is still used by another process (check with `ss -ltnp 'sport = :8765'`)")
    if problems:
        print("DeckForge did not fully stop: " + "; ".join(problems) + ".", file=sys.stderr, flush=True)
        return 1
    print("DeckForge processes of this user stopped; port 8765 and the daemon lock are free." if processes
          else "No DeckForge process running; port 8765 and the daemon lock are free.", flush=True)
    return 0


def _serve(open_browser: bool) -> int:
    try:
        import uvicorn
    except ImportError:
        print("Install the dependencies with `python -m pip install -e .`", file=sys.stderr); return 2
    current_build = build_id()
    running_api = api_status()
    if running_api is not None:
        if running_api.get("build") == current_build:
            print("DeckForge is already serving on http://127.0.0.1:8765.", flush=True)
            if open_browser:
                webbrowser.open("http://127.0.0.1:8765")
            return 0
        print(f"An old DeckForge instance (PID {running_api.get('pid', 'unknown')}) is serving on 8765. "
              "Run `deckforge restart` to replace it with the current code.", file=sys.stderr)
        return 2
    if port_in_use():
        print("Port 127.0.0.1:8765 is used by another process. Run `deckforge stop` or check `ss -ltnp 'sport = :8765'`.", file=sys.stderr)
        return 2

    child = None
    current = daemon_status()
    if current["running"]:
        expected = capture_profile()["mode"]
        running_mode = current.get("mode")
        compatible = running_mode == "auto" or running_mode == expected
        if current.get("build") == current_build and compatible:
            print(f"Using the running DeckForge daemon (PID {current.get('pid')}, mode {running_mode}).", flush=True)
        else:
            # An outdated or incompatible daemon would keep the keyboard grabbed
            # with old code; replace it instead of silently reusing it.
            pid = current.get("pid")
            print(f"Replacing the old daemon (PID {pid}, build {current.get('build') or 'unknown'}).", flush=True)
            if isinstance(pid, int) and pid_alive(pid):
                terminate([pid], grace=3)
            if daemon_status()["running"]:
                print("The old daemon did not release the lock. Run `deckforge stop` and try again.", file=sys.stderr)
                return 2
            current = {"running": False}
    if not current["running"]:
        log_dir = DATA_HOME / "logs"
        log_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(log_dir, 0o700)
        daemon_log = (log_dir / "daemon.log").open("a", encoding="utf-8")
        try:
            # Own session: the terminal's Ctrl+C reaches only `serve`, which then
            # stops this child itself. PDEATHSIG covers a killed parent.
            child = subprocess.Popen([sys.executable, "-m", "deckforge.cli", "daemon", "--parent-pid", str(os.getpid())],
                                     stdin=subprocess.DEVNULL, stdout=daemon_log, stderr=subprocess.STDOUT,
                                     start_new_session=True, close_fds=True, preexec_fn=die_with_parent)
        except OSError as exc:
            print(f"Could not start the action daemon: {exc}", file=sys.stderr)
            return 2
        finally:
            daemon_log.close()
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline and child.poll() is None and daemon_status().get("pid") != child.pid:
            time.sleep(.1)
        if child.poll() is not None or daemon_status().get("pid") != child.pid:
            print(f"The daemon did not start (code {child.poll()}). See {log_dir / 'daemon.log'}.", file=sys.stderr)
            _stop_child(child)
            return 2
        print(f"Action daemon started (PID {child.pid}); logs in {log_dir / 'daemon.log'}.", flush=True)

    # uvicorn handles SIGTERM gracefully and then re-raises it with the handler
    # that was installed before it started. With the default handler the process
    # would die there and skip the cleanup below, orphaning the daemon.
    def exit_on_signal(signum, _frame):
        raise SystemExit(128 + signum)
    signal.signal(signal.SIGTERM, exit_on_signal)
    signal.signal(signal.SIGHUP, lambda *_: os.kill(os.getpid(), signal.SIGTERM))
    if open_browser:
        import threading
        threading.Timer(1.0, lambda: webbrowser.open("http://127.0.0.1:8765")).start()
    try:
        uvicorn.run("deckforge.api:app", host="127.0.0.1", port=8765, log_level="info", timeout_graceful_shutdown=3)
    except KeyboardInterrupt:
        pass
    finally:
        if child is not None:
            _stop_child(child)
    return 0


def _stop_child(child: subprocess.Popen) -> None:
    if child.poll() is None:
        terminate([child.pid], grace=3)
    try:
        child.wait(timeout=1)
    except subprocess.TimeoutExpired:
        pass
    if child.poll() is None:
        print(f"Warning: daemon PID {child.pid} did not stop.", file=sys.stderr, flush=True)
    else:
        print(f"Action daemon PID {child.pid} stopped.", flush=True)


def _logs(lines: int, follow: bool) -> int:
    store = ProfileStore()

    def show(event):
        print(f"{event['created_at']} UTC  {event['kind']:<7} {event['message']}", flush=True)

    events = list(reversed(store.recent_events(max(1, lines))))
    for event in events:
        show(event)
    last_id = events[-1]["id"] if events else 0
    try:
        while follow:
            time.sleep(.5)
            for event in reversed(store.recent_events(100)):
                if event["id"] > last_id:
                    show(event); last_id = event["id"]
    except KeyboardInterrupt:
        pass
    return 0

if __name__ == "__main__": raise SystemExit(main())

