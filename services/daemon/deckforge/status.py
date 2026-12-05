"""Live status shared by the editor API and `deckforge status`."""
from __future__ import annotations

import os
from typing import Any

from . import build_id
from .daemon import daemon_status
from .device import capture_profile, d200_write_target, discover, environment
from .keyboard import keyboard_nodes
from .session import input_backend_status
from .store import ProfileStore


def runtime_state(store: ProfileStore, daemon: dict[str, Any]) -> dict[str, Any]:
    """Combine the daemon's last published state with whether it is alive.

    State rows survive the daemon, so a capture marked "active" by a process
    that is gone must not be shown as live.
    """
    state = store.get_state()
    capture = state.get("capture")
    link = state.get("host_link")
    if not daemon.get("running"):
        capture = {"state": "stopped", "message": "Action runner stopped. Start it with `deckforge serve`."}
    elif not capture or capture.get("pid") != daemon.get("pid"):
        capture = {"state": "starting", "message": "Daemon started; waiting for the first capture state."}
    if not daemon.get("running") or not link or link.get("pid") != daemon.get("pid"):
        link = None
    return {"capture": capture, "host_link": link, "device_info": state.get("device_info"),
            "last_button": state.get("last_button"), "last_action": state.get("last_action")}


def collect_status(store: ProfileStore, events: int = 8) -> dict[str, Any]:
    devices = discover()
    capture = capture_profile(devices)
    keyboards = keyboard_nodes() if devices else []
    accessible = any(h["readable"] for d in devices for i in d["interfaces"] for h in i["hidraw"] if i["number"].lower() == "00")
    write_node, write_reason = d200_write_target(devices)
    daemon = daemon_status()
    if daemon.get("running") and daemon.get("build") not in (None, build_id()):
        daemon["stale"] = True
    lcd_last = store.get_state().get("lcd_sync")
    return {"build": build_id(), "pid": os.getpid(),
            "devices": devices, "connected": bool(devices), "accessible": accessible,
            "keyboard": {"nodes": keyboards, "readable": any(n["readable"] for n in keyboards)},
            "lcd_sync": {"available": bool(write_node), "profile": "D200 2-interface" if write_node else None,
                         "reason": write_reason, "last": lcd_last},
            "profile": store.active_profile(), "page": store.active_page(), "session": environment(), "configured_buttons": len(store.buttons()),
            "input_capture": capture, "input_backend": input_backend_status(), "daemon": daemon,
            "runtime": runtime_state(store, daemon), "settings": store.settings(), "events": store.recent_events(events)}


def _systemd_unit(name: str) -> str:
    import shutil
    import subprocess
    systemctl = shutil.which("systemctl")
    if not systemctl:
        return "unavailable"
    try:
        result = subprocess.run([systemctl, "--user", "is-active", name], capture_output=True, text=True,
                                timeout=2, check=False, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        return "unknown"
    return result.stdout.strip() or "unknown"


def integrations(store: ProfileStore) -> list[dict[str, Any]]:
    """Checks of every system piece DeckForge relies on, with real results."""
    import shutil
    from pathlib import Path
    devices = discover()
    capture = capture_profile(devices)
    keyboards = keyboard_nodes() if devices else []
    write_node, write_reason = d200_write_target(devices)
    backend = input_backend_status()
    daemon = daemon_status()
    runtime = runtime_state(store, daemon)
    link = runtime["host_link"] or {}
    ydotoold = _systemd_unit("deckforge-ydotoold.service")
    udev_d200 = Path("/etc/udev/rules.d/99-deckforge-d200h.rules").is_file()
    udev_uinput = Path("/etc/udev/rules.d/70-deckforge-uinput.rules").is_file()

    def item(key, name, ok, detail, fix=None):
        return {"id": key, "name": name, "ok": ok, "detail": detail, "fix": fix}

    return [
        item("usb", "Ulanzi D200H (USB 2207:0019)", bool(devices),
             f"{capture['profile']}: {capture['reason']}" if devices else "Device not found",
             None if devices else "Connect the D200H and wait ~10 s (the firmware first restarts as 18d1:d002)."),
        item("keyboard", "Macro capture (interface 01)", any(n["readable"] for n in keyboards),
             ", ".join(f"{n['path']} ({'readable' if n['readable'] else 'no permission'})" for n in keyboards) or "evdev node not found",
             None if any(n["readable"] for n in keyboards) else "Install installers/udev/99-deckforge-d200h.rules and reconnect."),
        item("hidraw", "HID control interface (icons and host mode)", bool(write_node), write_node or write_reason,
             None if write_node else "The udev rule 99-deckforge-d200h.rules grants write access to the interface 0 hidraw."),
        item("daemon", "Action runner (daemon)", bool(daemon.get("running")),
             f"PID {daemon.get('pid')} · {runtime['capture'].get('message', '')}" if daemon.get("running") else runtime["capture"]["message"],
             None if daemon.get("running") else "Run `deckforge restart`."),
        item("host_link", "Firmware host mode (keep-alive)", link.get("keepalive") == "ok",
             link.get("message") or ("Keep-alive turned off in Automation" if not store.settings()["host_mode"] else "No data from the daemon"),
             None),
        item("input", f"Keyboard shortcuts ({backend['backend'] or 'no backend'})", bool(backend["ready"]), backend["detail"],
             None if backend["ready"] else "On GNOME Wayland: sudo ./scripts/setup-wayland-input.sh"),
        item("ydotoold", "deckforge-ydotoold service", ydotoold == "active", f"systemctl --user: {ydotoold}",
             None if ydotoold == "active" else "systemctl --user enable --now deckforge-ydotoold.service"),
        item("xdg-open", "Open URLs and files (xdg-open)", bool(shutil.which("xdg-open")),
             shutil.which("xdg-open") or "xdg-open not found", None if shutil.which("xdg-open") else "sudo apt install xdg-utils"),
        item("udev", "DeckForge udev rules", udev_d200 and udev_uinput,
             f"99-deckforge-d200h.rules: {'installed' if udev_d200 else 'missing'} · 70-deckforge-uinput.rules: {'installed' if udev_uinput else 'missing'}",
             None if udev_d200 and udev_uinput else "Review installers/udev and install the rules with sudo."),
    ]
