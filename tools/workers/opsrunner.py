#!/usr/bin/env python3
"""HysHys ops runner: runs PowerShell command files that the architect (Claude) drops into .workers/commands/.

Started at logon by Task Scheduler (tools/workers/register-opsrunner.ps1), hidden (pythonw). No model, no tokens.

- One instance only: an exclusive lock on .workers/commands/runner.lock, held while the process lives (released by
  Windows when it exits or crashes). A second start exits at once.
- Every 5 s: picks the oldest <id>.ps1 (at least 2 s old), runs it in the repo root in its own PowerShell process,
  streams stdout+stderr to <id>.out.txt, then writes <id>.result.json (exit code, times, timed_out) and renames the
  command to <id>.done.ps1. One command at a time.
- Timeout per command: first line "# timeout-min: N" (default 90); the whole process tree is killed on timeout.
- Housekeeping: done/out/result files older than 7 days are deleted; runner.log is trimmed at 1 MB.
- Heartbeat: runner.json (pid, started, last_poll, current command).
Stop: Task Scheduler -> "HysHys OpsRunner" -> End, or kill the pythonw process. Python 3 standard library only.
"""
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DIR = ROOT / ".workers" / "commands"
LOG = DIR / "runner.log"
STATUS = DIR / "runner.json"
LOCK = DIR / "runner.lock"
POLL_SECONDS = 5
SETTLE_SECONDS = 2
DEFAULT_TIMEOUT_MIN = 90
KEEP_DAYS = 7
LOG_MAX_BYTES = 1_000_000
IS_WIN = os.name == "nt"

_started = datetime.now(timezone.utc).isoformat(timespec="seconds")


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def log(msg):
    try:
        with LOG.open("a", encoding="utf-8") as f:
            f.write(f"{now()} {msg}\n")
    except OSError:
        pass


def single_instance():
    """Hold an exclusive lock for the life of the process; exit if another runner holds it."""
    DIR.mkdir(parents=True, exist_ok=True)
    handle = open(LOCK, "a+")
    try:
        if IS_WIN:
            import msvcrt
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        sys.exit(0)
    return handle   # keep the handle (and the lock) for the whole run


def heartbeat(current=None):
    try:
        STATUS.write_text(json.dumps({"pid": os.getpid(), "started": _started, "last_poll": now(),
                                      "current": current}), encoding="utf-8")
    except OSError:
        pass


def timeout_minutes(text):
    first = text.lstrip("\ufeff").splitlines()[0] if text.strip() else ""
    if first.lower().startswith("# timeout-min:"):
        try:
            return max(1, int(first.split(":", 1)[1].strip()))
        except ValueError:
            pass
    return DEFAULT_TIMEOUT_MIN


def kill_tree(proc):
    if IS_WIN:
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True)
    else:
        proc.kill()


def run_one(cmd_file):
    cid = cmd_file.stem
    text = cmd_file.read_text(encoding="utf-8-sig", errors="replace")
    minutes = timeout_minutes(text)
    running = DIR / f"{cid}.running.ps1"
    out_file = DIR / f"{cid}.out.txt"
    # Wrapper: UTF-8 output, repo root, and the exit code of the last native command.
    wrapped = ("[Console]::OutputEncoding = [Text.Encoding]::UTF8\n"
               f"Set-Location '{ROOT}'\n"
               "$global:LASTEXITCODE = 0\n"
               f"{text}\n"
               "exit $LASTEXITCODE\n")
    running.write_text(wrapped, encoding="utf-8-sig")   # BOM so PowerShell 5 reads UTF-8
    cmd_file.unlink()

    started = time.time()
    heartbeat(cid)
    log(f"start {cid} (timeout {minutes} min)")
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUNBUFFERED="1")
    timed_out = False
    with out_file.open("w", encoding="utf-8", errors="replace") as out:
        shell = ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(running)] \
            if IS_WIN else ["pwsh", "-NoProfile", "-File", str(running)]
        proc = subprocess.Popen(shell, cwd=str(ROOT), stdout=out, stderr=subprocess.STDOUT, env=env,
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        deadline = started + minutes * 60
        while proc.poll() is None:
            if time.time() > deadline:
                kill_tree(proc)
                timed_out = True
                break
            heartbeat(cid)
            time.sleep(POLL_SECONDS)
        rc = proc.wait()
    result = {"id": cid, "exit": rc, "timed_out": timed_out, "started": datetime.fromtimestamp(started, timezone.utc)
              .isoformat(timespec="seconds"), "finished": now(), "seconds": round(time.time() - started)}
    (DIR / f"{cid}.result.json").write_text(json.dumps(result), encoding="utf-8")
    try:
        running.replace(DIR / f"{cid}.done.ps1")
    except OSError:
        pass
    log(f"done {cid} exit={rc} timed_out={timed_out} {result['seconds']} s")
    heartbeat(None)


def housekeeping():
    cutoff = time.time() - KEEP_DAYS * 86400
    for p in DIR.glob("*"):
        if p.suffix in (".txt", ".json", ".ps1") and (p.name.endswith((".done.ps1", ".out.txt", ".result.json"))):
            try:
                if p.stat().st_mtime < cutoff:
                    p.unlink()
            except OSError:
                pass
    try:
        if LOG.exists() and LOG.stat().st_size > LOG_MAX_BYTES:
            data = LOG.read_bytes()[-LOG_MAX_BYTES // 2:]
            LOG.write_bytes(data)
    except OSError:
        pass


def pending():
    ready = []
    cutoff = time.time() - SETTLE_SECONDS
    for p in DIR.glob("*.ps1"):
        if p.name.endswith((".done.ps1", ".running.ps1")):
            continue
        try:
            if p.stat().st_mtime <= cutoff:
                ready.append(p)
        except OSError:
            pass
    return sorted(ready, key=lambda p: p.stat().st_mtime)


def main():
    _lock = single_instance()
    log(f"runner started pid={os.getpid()} root={ROOT}")
    # A command left as .running by a crash is reported, not rerun.
    for stale in DIR.glob("*.running.ps1"):
        cid = stale.name[:-len(".running.ps1")]
        (DIR / f"{cid}.result.json").write_text(json.dumps({"id": cid, "exit": None, "interrupted": True,
                                                            "finished": now()}), encoding="utf-8")
        stale.replace(DIR / f"{cid}.done.ps1")
        log(f"interrupted {cid} (runner restarted)")
    last_housekeeping = 0.0
    while True:
        heartbeat()
        for cmd in pending():
            try:
                run_one(cmd)
            except Exception as e:   # one bad command never stops the runner
                log(f"error {cmd.name}: {e!r}")
        if time.time() - last_housekeeping > 3600:
            housekeeping()
            last_housekeeping = time.time()
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
