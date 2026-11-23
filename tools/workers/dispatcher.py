#!/usr/bin/env python3
"""HysHys worker dispatcher: headless Claude Code workers (build) and reviewers (review), one git worktree per task.

Run from the repo root in PowerShell (ANTHROPIC_API_KEY set, or in ~/.config/anthropic/api_key, or in .env):

  python tools/workers/dispatcher.py run .workers/queue/3i-pwreset.md             # build + verify + commit + PR
  python tools/workers/dispatcher.py run .workers/queue/3i-pwreset.md --no-pr     # no push, no PR
  python tools/workers/dispatcher.py run .workers/queue/3i-pwreset.md --verify-only
  python tools/workers/dispatcher.py run .workers/queue/3i-pwreset.md --fresh     # drop the old worktree first
  python tools/workers/dispatcher.py group 3i                                     # next round of every 3i task, in parallel
  python tools/workers/dispatcher.py sync 3i                                      # merge origin/main into 3i branches (Haiku resolves conflicts)
  python tools/workers/dispatcher.py review 3i                                    # review every task of group 3i
  python tools/workers/dispatcher.py review 3i-pwreset                            # review one task
  python tools/workers/dispatcher.py runs [task-or-group]                         # run history and cost totals
  python tools/workers/dispatcher.py merge 3i-pwreset                             # squash-merge (CI green, newest review approves the head) with the task cost in the commit
  python tools/workers/dispatcher.py merge 3i-pwreset --force-unreviewed          # skip the review check (docs-only emergencies)
  python tools/workers/dispatcher.py check .workers/queue/3i-pwreset.md           # check task files (kind, sections, regression guard)
  python tools/workers/dispatcher.py backup [--no-push]                           # copy .workers/ state to branch workers-state

Task files live in .workers/queue/*.md (front matter: id, group, title, role, model, paths, setup, verify; body = spec;
setup = commands run in the worktree before the worker, e.g. a package install the worker may not run).
Follow-up rounds use the same id, so they continue in the same worktree and branch (task/<id>).
Every run appends one line to .workers/runs.jsonl; full worker output goes to .workers/logs/.
Backup: `.workers/` (specs, done, reviews, runs.jsonl, deploy.json) is copied to branch `workers-state` after every
dispatcher command (`dispatcher.py backup` by hand). Restore on a new machine (Git Bash):
`git fetch origin workers-state; mkdir .workers; git archive origin/workers-state | tar -x -C .workers`
The dispatcher never trusts a worker's own verdict or exit code: it reads the JSON result and runs verify itself.
Python 3 standard library only.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ROLES = ROOT / "tools" / "workers" / "roles"
STATE = ROOT / ".workers"
QUEUE = STATE / "queue"
RUNS = STATE / "runs.jsonl"
WT_BASE = ROOT.parent / (ROOT.name + "-wt")
IS_WIN = os.name == "nt"


# ---------- small helpers ----------

def parse_front_matter(path):
    """Tiny YAML subset: 'key: value' and 'key:' followed by '  - item' lines."""
    text = path.read_text(encoding="utf-8")
    meta, body = {}, text
    if text.lstrip().startswith("---"):
        _, fm, body = text.lstrip().split("---", 2)
        key = None
        for line in fm.splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            if stripped.startswith("- ") and key:
                if not isinstance(meta.get(key), list):
                    meta[key] = []
                meta[key].append(stripped[2:].strip())
            elif ":" in line:
                key, val = line.split(":", 1)
                key, val = key.strip(), scalar_value(val)
                meta[key] = val if val and val != "[]" else []
    return meta, body.strip()


def scalar_value(raw):
    """A front matter value: an inline ' # comment' is dropped unless the value is quoted."""
    val = raw.strip()
    if val.startswith("#"):
        return ""
    if not val.startswith(('"', "'")):
        val = re.split(r"\s+#", val, maxsplit=1)[0].strip()
    return val.strip('"')


def front_matter_text(meta):
    lines = ["---"]
    for k, v in meta.items():
        if isinstance(v, list):
            lines.append(f"{k}:")
            lines += [f"  - {item}" for item in v]
        else:
            lines.append(f'{k}: "{v}"' if k == "title" else f"{k}: {v}")
    lines.append("---")
    return "\n".join(lines)


def run(cmd, cwd, timeout=None, stdin_text=None, env=None):
    """Run a command; on timeout kill the whole process tree. Returns (rc, stdout, stderr)."""
    proc = subprocess.Popen(
        cmd, cwd=str(cwd), stdin=subprocess.PIPE if stdin_text is not None else None,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
        text=True, encoding="utf-8", errors="replace")
    try:
        out, err = proc.communicate(input=stdin_text, timeout=timeout)
        return proc.returncode, out, err
    except subprocess.TimeoutExpired:
        if IS_WIN:
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True)
        else:
            proc.kill()
        out, err = proc.communicate()
        return -999, out, (err or "") + "\n[dispatcher] TIMEOUT"


def git(*args, cwd=ROOT, check=True):
    rc, out, err = run(["git", *args], cwd)
    if check and rc != 0:
        sys.exit(f"[dispatcher] git {' '.join(args)} failed:\n{tail(err)}")
    return rc, out.strip()


def tail(text, n=30):
    return "\n".join((text or "").strip().splitlines()[-n:])


def need(exe):
    path = shutil.which(exe)
    if not path:
        sys.exit(f"[dispatcher] '{exe}' not found on PATH")
    return path


def say(msg):
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def stamp():
    return datetime.now().strftime("%Y%m%d-%H%M%S")


def append_run(entry):
    STATE.mkdir(parents=True, exist_ok=True)
    with RUNS.open("a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def read_runs():
    if not RUNS.exists():
        return []
    rows = []
    for line in RUNS.read_text(encoding="utf-8").splitlines():
        try:
            rows.append(json.loads(line))
        except json.JSONDecodeError:
            pass
    return rows


def queue_tasks():
    """All task files in the queue as (path, meta, body)."""
    return [(p, *parse_front_matter(p)) for p in sorted(QUEUE.glob("*.md"))]


# ---------- per-task lock (no two dispatchers on one worktree) ----------

def pid_alive(pid):
    if IS_WIN:   # os.kill(pid, 0) would terminate the process on Windows
        rc, out, _ = run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], ROOT)
        return str(pid) in out
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def acquire_lock(task_id):
    locks = STATE / "locks"
    locks.mkdir(parents=True, exist_ok=True)
    lock = locks / f"{task_id}.lock"
    if lock.exists():
        try:
            info = json.loads(lock.read_text(encoding="utf-8"))
            if pid_alive(int(info["pid"])):
                sys.exit(f"[dispatcher] task {task_id} is already running (pid {info['pid']}, since {info['since']})")
        except (ValueError, KeyError, json.JSONDecodeError):
            pass
    lock.write_text(json.dumps({"pid": os.getpid(), "since": now_iso()}), encoding="utf-8")
    return lock


def release_lock(lock):
    try:
        lock.unlink()
    except OSError:
        pass


# ---------- worktree ----------

def ensure_worktree(task_id, fresh):
    branch = f"task/{task_id}"
    wt = WT_BASE / task_id
    git("fetch", "origin", "--quiet")
    branch_exists = git("rev-parse", "--verify", "--quiet", branch, check=False)[0] == 0
    if wt.exists() and fresh:
        git("worktree", "remove", "--force", str(wt))
        if branch_exists:
            git("branch", "-D", branch)
        branch_exists = False
    if not wt.exists():
        WT_BASE.mkdir(parents=True, exist_ok=True)
        if branch_exists:
            git("worktree", "add", str(wt), branch)
        else:
            git("worktree", "add", "-b", branch, str(wt), "origin/main")
        say(f"worktree {wt} on {branch}")
    else:
        say(f"reusing worktree {wt}")
    return wt, branch


def ensure_node_modules(wt):
    web = wt / "web"
    if (web / "package.json").exists() and not (web / "node_modules").exists():
        say("npm ci in web/ (first run in this worktree)")
        rc, out, err = run([need("npm"), "ci", "--no-audit", "--no-fund", "--loglevel=error"], web, timeout=900)
        if rc != 0:
            sys.exit(f"[dispatcher] npm ci failed:\n{tail(err or out)}")


# ---------- claude ----------

DENIAL_LINES = 10
DENIAL_STATUS_AT = 3


def denial_lines(denials):
    """One log line per blocked tool call (at most DENIAL_LINES): tool name and the first 120 characters of its input.

    Inputs that name .env are not shown at all, so a secret path never reaches the log."""
    lines = []
    for d in (denials or [])[:DENIAL_LINES]:
        if not isinstance(d, dict):
            d = {"tool_name": str(d)}
        tin = d.get("tool_input") if isinstance(d.get("tool_input"), dict) else {}
        text = " ".join(str(tin.get("command") or tin.get("file_path") or tin.get("pattern") or "").split())
        if ".env" in text:
            text = "(names .env; not shown)"
        lines.append(f"denied: {d.get('tool_name') or '?'}: {text[:120]}")
    return lines


def report_denials(denials):
    """Print the blocked tool calls of a worker round, and one status line when there are several."""
    for line in denial_lines(denials):
        say("  " + line)
    if denials and len(denials) >= DENIAL_STATUS_AT:
        say(f"{len(denials)} blocked commands (see the dispatch log)")


def load_api_key():
    """ANTHROPIC_API_KEY for the child process only: env var, then ~/.config/anthropic/api_key, then .env."""
    if os.environ.get("ANTHROPIC_API_KEY"):
        return True
    key_file = Path.home() / ".config" / "anthropic" / "api_key"
    candidates = []
    if key_file.is_file():
        candidates.append(key_file.read_text(encoding="utf-8").strip())
    env_file = ROOT / ".env"
    if env_file.is_file():
        for line in env_file.read_text(encoding="utf-8-sig").splitlines():
            if line.strip().startswith("ANTHROPIC_API_KEY="):
                candidates.append(line.split("=", 1)[1].strip().strip('"').strip("'"))
    for key in candidates:
        if key:
            os.environ["ANTHROPIC_API_KEY"] = key
            return True
    return False


def run_claude(task_id, role, meta, prompt, cwd):
    """Run one headless Claude Code session; returns a dict with cost, tokens and the final message."""
    role_meta, _ = parse_front_matter(ROLES / f"{role}.md")
    model = meta.get("model") or role_meta.get("model", "haiku")
    max_turns = str(meta.get("max_turns") or role_meta.get("max_turns", "60"))
    timeout = int(meta.get("timeout_min") or role_meta.get("timeout_min", "60")) * 60
    allowed = role_meta.get("allowed_tools", [])
    if isinstance(allowed, list):
        allowed = ",".join(allowed)

    if not load_api_key():
        sys.exit("[dispatcher] no ANTHROPIC_API_KEY: set it, or put it in ~/.config/anthropic/api_key or .env")

    cmd = [need("claude"), "-p", "--model", model, "--max-turns", max_turns,
           "--output-format", "json", "--permission-mode", "acceptEdits"]
    if allowed:
        cmd += ["--allowedTools", allowed]

    say(f"{role} start: model={model} max_turns={max_turns} timeout={timeout // 60} min")
    t0 = time.time()
    rc, out, err = run(cmd, cwd, timeout=timeout, stdin_text=prompt)
    elapsed = time.time() - t0

    (STATE / "logs").mkdir(parents=True, exist_ok=True)
    log = STATE / "logs" / f"{task_id}-{stamp()}-{role}.json"
    log.write_text(out or "", encoding="utf-8")
    if err.strip():
        log.with_suffix(".stderr.txt").write_text(err, encoding="utf-8")

    result = None
    try:
        result = json.loads(out)
    except (json.JSONDecodeError, TypeError):
        for line in reversed((out or "").strip().splitlines()):
            if line.strip().startswith("{"):
                try:
                    result = json.loads(line)
                    break
                except json.JSONDecodeError:
                    pass

    info = {"role": role, "model": model, "exit_code": rc, "wall_seconds": round(elapsed),
            "is_error": True, "summary": "", "cost_usd": None, "num_turns": None, "tokens": {},
            "terminal_reason": None, "permission_denials": 0, "session_id": None,
            "log": str(log.relative_to(ROOT))}
    if result:
        u = result.get("usage") or {}
        info.update({
            "is_error": bool(result.get("is_error", True)),
            "summary": result.get("result", "") or "",
            "cost_usd": result.get("total_cost_usd"),
            "num_turns": result.get("num_turns"),
            "terminal_reason": result.get("terminal_reason") or result.get("subtype"),
            "permission_denials": len(result.get("permission_denials") or []),
            "session_id": result.get("session_id"),
            "tokens": {"input": u.get("input_tokens", 0), "cache_write": u.get("cache_creation_input_tokens", 0),
                       "cache_read": u.get("cache_read_input_tokens", 0), "output": u.get("output_tokens", 0)},
        })
    else:
        info["summary"] = "[no JSON result] " + tail(err or out, 15)
    total_tokens = sum(info["tokens"].values()) if info["tokens"] else 0
    say(f"{role} done: is_error={info['is_error']} turns={info['num_turns']} "
        f"tokens={total_tokens / 1e6:.1f}M cost=${info['cost_usd'] or 0:.2f} "
        f"({elapsed / 60:.1f} min, {info['permission_denials']} blocked commands)")
    if result:
        report_denials(result.get("permission_denials"))
    return info


def run_entry(task_id, round_name, kind, info, **extra):
    """One line of runs.jsonl (no long texts; the full output is in the log file)."""
    tokens = info.get("tokens") or {}
    entry = {"ts": now_iso(), "task": task_id, "round": round_name, "kind": kind,
             "role": info.get("role"), "model": info.get("model"),
             "cost_usd": info.get("cost_usd"), "tokens_total": sum(tokens.values()) if tokens else None,
             "tokens": tokens, "turns": info.get("num_turns"), "wall_seconds": info.get("wall_seconds"),
             "is_error": info.get("is_error"), "blocked_commands": info.get("permission_denials"),
             "log": info.get("log")}
    entry.update(extra)
    return entry


# ---------- run (build) ----------

def scope_text(paths):
    """The 'allowed paths' lines of a worker prompt; empty when the task names no paths."""
    if not paths:
        return ""
    lines = "\n".join(f"  - {p}" for p in paths)
    return ("- You may change only files under these paths (the dispatcher commits nothing if any other file changed):\n"
            f"{lines}\n"
            "  If the task needs a file outside them, do not edit it: stop and name the file and why in your final message.\n")


def build_prompt(task_id, branch, role_body, body, paths=None):
    return f"""{role_body}

# Task {task_id}

{body}

# How to finish
- You are in a git worktree on branch `{branch}`. Work only inside this folder.
{scope_text(paths)}- Read AGENTS.md first (by line range as needed) and follow its recipes and rules.
- Run the targeted tests for what you changed until they pass. The dispatcher runs the full verify list after you.
- Do not run git add/commit/push and do not open a PR: leave your changes in the working tree; the dispatcher
  commits them after you finish. Use only your Bash tool (not PowerShell) and avoid `cd ... &&` chains.
- Your final message becomes the PR description (or PR comment for a follow-up round): what changed (short
  bullets), tests you ran and their results, anything left open or decided by you. No diffs, no logs, no secrets.
"""


def task_costs(task_id):
    """Cost of every recorded run of a task, from runs.jsonl: total, tokens and a per-kind breakdown."""
    parts, total, tokens = {}, 0.0, 0
    for r in read_runs():
        if r.get("task") != task_id or not r.get("cost_usd"):
            continue
        kind = r.get("kind") or "run"
        if kind == "build" and "-fix" in (r.get("round") or ""):
            kind = "fix"
        key = (kind, r.get("model") or "-")
        cost, n = parts.get(key, (0.0, 0))
        parts[key] = (cost + r["cost_usd"], n + 1)
        total += r["cost_usd"]
        tokens += r.get("tokens_total") or 0
    return total, tokens, parts


def cost_lines(task_id, extra=None):
    """Lines for a commit or PR body. extra = (kind, model, cost, tokens) of a run not yet in runs.jsonl."""
    total, tokens, parts = task_costs(task_id)
    if extra and extra[2]:
        kind, model, cost, tok = extra
        c, n = parts.get((kind, model), (0.0, 0))
        parts[(kind, model)] = (c + cost, n + 1)
        total += cost
        tokens += tok or 0
    order = {"build": 0, "fix": 1, "review": 2, "sync": 3}
    items = [f"{k}: {m} ${c:.2f}" + (f" ({n})" if n > 1 else "")
             for (k, m), (c, n) in sorted(parts.items(), key=lambda kv: (order.get(kv[0][0], 9), kv[0][1]))]
    return [f"Cost (Anthropic API, from runs.jsonl): ${total:.2f}",
            f"- {' · '.join(items) or 'no recorded runs'}",
            f"- {tokens / 1e6:.1f}M tokens",
            "Architect (Claude subscription) not included."]


def line_ending_only_files(wt):
    """Changed tracked files whose only change is line endings (empty under --ignore-cr-at-eol).
    New (untracked) files are not listed: git diff does not show them."""
    _, names = git("diff", "--name-only", cwd=wt)
    refused = []
    for name in (n for n in names.splitlines() if n):
        _, raw = git("diff", "--", name, cwd=wt)
        _, ignoring_cr = git("diff", "--ignore-cr-at-eol", "--", name, cwd=wt)
        if raw and not ignoring_cr:
            refused.append(name)
    return refused


def commit_changes(task_id, meta, wt, worker=None):
    """Commit whatever the worker left in the working tree (the worker has no git rights)."""
    _, dirty = git("status", "--porcelain", cwd=wt)
    if not dirty:
        return False
    title = meta.get("title") or f"Task {task_id}"
    lines = [title, ""]
    if worker and worker.get("cost_usd") is not None:
        tok = sum((worker.get("tokens") or {}).values())
        total, _, _ = task_costs(task_id)
        lines.append(f"Worker: Claude Code headless ({worker.get('model')}), ${worker['cost_usd']:.2f}, "
                     f"{worker.get('num_turns')} turns, {tok / 1e6:.1f}M tokens · task total so far "
                     f"${total + worker['cost_usd']:.2f}")
    else:
        lines.append(f"Worker: Claude Code headless (dispatcher task {task_id})")
    lines += ["", "Co-Authored-By: Claude <noreply@anthropic.com>"]
    msg = "\n".join(lines)
    git("add", "-A", cwd=wt)
    git("commit", "-q", "-m", msg, cwd=wt)
    say(f"committed {len(dirty.splitlines())} changed files")
    return True


def last_build_summary(task_id):
    """Newest non-empty final message of a coder worker for this task (a max-turns run leaves none)."""
    for log in sorted((STATE / "logs").glob(f"{task_id}-*-coder.json"), reverse=True):
        try:
            text = json.loads(log.read_text(encoding="utf-8")).get("result") or ""
        except (OSError, json.JSONDecodeError):
            continue
        if text.strip():
            return text
    return ""


def inspect_branch(wt, allowed_paths):
    _, commits = git("log", "origin/main..HEAD", "--oneline", cwd=wt)
    _, dirty = git("status", "--porcelain", cwd=wt)
    _, files = git("diff", "--name-only", "origin/main...HEAD", cwd=wt)
    files = [f for f in files.splitlines() if f]
    # porcelain "XY path" (first line may have lost its leading space to strip()); renames are "old -> new"
    pending = [line.split(None, 1)[1].split(" -> ")[-1].strip().strip('"')
               for line in dirty.splitlines() if len(line.split(None, 1)) == 2]
    outside = []
    if allowed_paths:
        outside = [f for f in files + pending if not any(f.startswith(p) for p in allowed_paths)]
    return {"commits": [c for c in commits.splitlines() if c], "uncommitted": pending,
            "files_changed": files, "outside_scope": outside}


def verify(wt, commands):
    results = []
    for c in commands:
        say(f"verify: {c}")
        t0 = time.time()
        if IS_WIN:
            # PowerShell 5 only reports the last command of a ';' chain: check every native exit code
            parts = [p.strip() for p in c.split(";") if p.strip()]
            guarded = "$global:LASTEXITCODE = 0; " + " ".join(
                f"{p}; if ($LASTEXITCODE -ne 0) {{ exit $LASTEXITCODE }};" for p in parts)
            cmd = ["powershell", "-NoProfile", "-NonInteractive", "-Command", guarded]
        else:
            cmd = ["bash", "-lc", c.replace(";", " &&")]
        rc, out, err = run(cmd, wt, timeout=1800)
        ok = rc == 0
        results.append({"command": c, "ok": ok, "seconds": round(time.time() - t0),
                        "tail": "" if ok else tail((out or "") + "\n" + (err or ""))})
        say(f"  {'ok' if ok else 'FAILED'} ({round(time.time() - t0)} s)")
    return results


def pr_body(summary, worker, checks):
    lines = [summary.strip() or "(worker gave no summary)", "", "---"]
    if worker:
        lines.append(f"**Worker:** Claude Code headless · model `{worker.get('model')}` · role `{worker.get('role')}`")
        lines.append(f"**Cost:** ${worker.get('cost_usd') or 0:.2f} · {worker.get('num_turns')} turns · "
                     f"{(worker.get('wall_seconds') or 0) / 60:.0f} min")
    lines += ["", "**Dispatcher verify:**"]
    lines += [f"- {'✅' if c['ok'] else '❌'} `{c['command']}` ({c['seconds']} s)" for c in checks]
    lines += ["", "🤖 Generated with [Claude Code](https://claude.com/claude-code)"]
    return "\n".join(lines)


def push_and_pr(meta, task_id, wt, branch, body):
    """Push; open a draft PR, or comment on the existing one. Returns the PR/comment URL or None."""
    with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False, encoding="utf-8") as f:
        f.write(body)
        body_file = f.name
    try:
        git("push", "-u", "origin", branch, "--quiet", cwd=wt)
        rc, out, err = run([need("gh"), "pr", "create", "--draft", "--base", "main", "--head", branch,
                            "--title", meta.get("title") or f"Task {task_id}", "--body-file", body_file], wt)
        if rc == 0:
            return out.strip().splitlines()[-1]
        if "already exists" in (err or ""):
            return pr_comment(branch, wt, body_file)
        say(f"gh pr create failed:\n{tail(err)}")
        return None
    finally:
        os.unlink(body_file)


def pr_comment(branch, wt, body_file):
    rc, out, err = run([need("gh"), "pr", "comment", branch, "--body-file", body_file], wt)
    if rc != 0:
        say(f"gh pr comment failed:\n{tail(err)}")
        return None
    say("commented on the existing PR")
    return out.strip().splitlines()[-1] if out.strip() else branch


def ci_status(wt, sha):
    """GitHub check runs for a commit: (state, failed_names); state is pending|success|failure|none."""
    rc, out, err = run([need("gh"), "api", f"repos/{{owner}}/{{repo}}/commits/{sha}/check-runs",
                        "--jq", '.check_runs[] | "\\(.name)\\t\\(.status)\\t\\(.conclusion)"'], wt)
    if rc != 0:
        return "none", []
    runs = [line.split("\t") for line in out.strip().splitlines() if line.count("\t") == 2]
    if not runs:
        return "none", []
    failed = [n for n, s, c in runs if s == "completed" and c not in ("success", "skipped", "neutral")]
    if failed:
        return "failure", failed
    if any(s != "completed" for _, s, _ in runs):
        return "pending", []
    return "success", []


def wait_for_ci(wt, sha, timeout_min=20):
    say(f"waiting for CI on {sha}")
    start = time.time()
    while time.time() - start < timeout_min * 60:
        state, failed = ci_status(wt, sha)
        if state in ("success", "failure"):
            say(f"CI {state}" + (f": {', '.join(failed)}" if failed else ""))
            return state, failed
        if state == "none" and time.time() - start > 180:   # checks usually appear within seconds
            say("CI: no checks reported after 3 min")
            return "none", []
        time.sleep(20)
    say("CI: still pending at timeout")
    return "pending", []


# ---------- task checks (before any worktree or worker) ----------

TASK_SECTIONS = ["## Goal", "## Behaviour", "## Tests", "## Out of scope"]
TASK_KINDS = ("feature", "bug", "chore")


def section_text(body, heading):
    """Text under a heading (exact line, up to the next '## ' heading), or None when the heading is missing."""
    lines = body.splitlines()
    starts = [i for i, ln in enumerate(lines) if ln.rstrip() == heading]
    if not starts:
        return None
    out = []
    for ln in lines[starts[0] + 1:]:
        if ln.startswith("## "):
            break
        out.append(ln)
    return "\n".join(out).strip()


def check_task(meta, body):
    """Errors and warnings for one task file.

    A review round (## Review round) written by the dispatcher is not checked. An architect fix round (## Fix round)
    gets no section warnings, but the kind rules still apply to it.
    """
    stripped = body.lstrip()
    if stripped.startswith("## Review round"):
        return [], []
    errors, warnings = [], []
    if not stripped.startswith("## Fix round"):
        for heading in TASK_SECTIONS:
            if section_text(body, heading) is None:
                warnings.append(f"missing section: {heading}")
    kind = meta.get("kind") or "feature"
    if kind not in TASK_KINDS:
        errors.append("kind must be feature, bug or chore")
    elif kind == "bug" and not section_text(body, "## Regression guard"):
        errors.append("kind: bug needs a ## Regression guard section that names a test or check")
    return errors, warnings


def cmd_check(argv):
    ap = argparse.ArgumentParser(prog="dispatcher.py check", description="Check task files without running them.")
    ap.add_argument("tasks", nargs="+", type=Path)
    args = ap.parse_args(argv)
    failed = False
    for path in args.tasks:
        meta, body = parse_front_matter(path)
        errors, warnings = check_task(meta, body)
        for e in errors:
            print(f"{path}: error: {e}")
        for w in warnings:
            print(f"{path}: warning: {w}")
        if errors:
            failed = True
        else:
            print(f"ok {path}")
    return 1 if failed else 0


def cmd_run(argv):
    ap = argparse.ArgumentParser(prog="dispatcher.py run", description="Build one task with a headless worker.")
    ap.add_argument("task", type=Path)
    ap.add_argument("--no-pr", action="store_true", help="do not push or open a PR")
    ap.add_argument("--verify-only", action="store_true", help="skip the worker; commit + verify the worktree")
    ap.add_argument("--fresh", action="store_true", help="remove the existing worktree and branch first")
    ap.add_argument("--no-ci-wait", action="store_true", help="do not wait for GitHub CI after pushing")
    args = ap.parse_args(argv)

    task_path = args.task if args.task.is_absolute() else (Path.cwd() / args.task)
    meta, body = parse_front_matter(task_path)
    task_id = meta.get("id") or task_path.stem
    if not args.verify_only:
        errors, warnings = check_task(meta, body)
        for w in warnings:
            say("warning: " + w)
        if errors:
            for e in errors:
                say("error: " + e)
            return 2
    lock = acquire_lock(task_id)
    try:
        return _cmd_run(args, task_path, meta, body, task_id)
    finally:
        release_lock(lock)


def _cmd_run(args, task_path, meta, body, task_id):
    round_name = task_path.stem

    wt, branch = ensure_worktree(task_id, args.fresh)
    ensure_node_modules(wt)

    # setup: commands the architect allows before the worker (package installs the worker may not run).
    # They run once per round in the worktree, like verify; a failure stops the round before the worker.
    if not args.verify_only and meta.get("setup"):
        done = verify(wt, meta.get("setup") or [])
        if not all(c["ok"] for c in done):
            sys.exit("[dispatcher] setup failed:\n" + "\n".join(c["tail"] for c in done if not c["ok"]))

    worker = None
    if not args.verify_only:
        role = meta.get("role", "coder")
        _, role_body = parse_front_matter(ROLES / f"{role}.md")
        prompt = build_prompt(task_id, branch, role_body, body, meta.get("paths") or [])
        worker = run_claude(task_id, role, meta, prompt, wt)

    info = inspect_branch(wt, meta.get("paths") or [])
    eol_only = line_ending_only_files(wt)
    for name in eol_only:
        say(f"line-ending-only change: {name}")
    if eol_only:
        say("not committing: a file changed only its line endings")
    elif info["outside_scope"]:
        say("files outside the task's paths; not committing: " + ", ".join(info["outside_scope"][:5]))
    elif commit_changes(task_id, meta, wt, worker):
        info = inspect_branch(wt, meta.get("paths") or [])
    checks = verify(wt, meta.get("verify") or [])

    problems = []
    if worker and worker.get("is_error"):
        problems.append(f"worker error ({worker.get('terminal_reason')})")
    if not info["commits"]:
        problems.append("no commits")
    if info["uncommitted"]:
        problems.append(f"{len(info['uncommitted'])} uncommitted files")
    if info["outside_scope"]:
        problems.append(f"files outside scope: {', '.join(info['outside_scope'][:5])}")
    problems += [f"line-ending-only change: {name}" for name in eol_only]
    problems += [f"verify failed: {c['command']}" for c in checks if not c["ok"]]

    pr_url, ci = None, None
    _, sha = git("rev-parse", "--short", "HEAD", cwd=wt)
    if not problems and not args.no_pr:
        summary = worker["summary"] if worker else last_build_summary(task_id)
        pr_url = push_and_pr(meta, task_id, wt, branch, pr_body(summary, worker, checks))
        if pr_url and not args.no_ci_wait:
            _, full_sha = git("rev-parse", "HEAD", cwd=wt)
            ci, failed = wait_for_ci(wt, full_sha)
            if ci != "success":
                problems.append(f"CI {ci}" + (f": {', '.join(failed)}" if failed else ""))

    status = "ok" if not problems else "needs_attention"
    append_run(run_entry(
        task_id, round_name, "verify" if args.verify_only else "build", worker or {},
        group=meta.get("group"), branch=branch, commit=sha, pr=pr_url, ci=ci, status=status, problems=problems,
        verify_ok=sum(c["ok"] for c in checks), verify_total=len(checks),
        files_changed=len(info["files_changed"]),
        failed_verify=[{"command": c["command"], "tail": c["tail"]} for c in checks if not c["ok"]]))

    say(f"status: {status} @ {sha}" + (f" -> {pr_url}" if pr_url else ""))
    for p in problems:
        say(f"  - {p}")
    if info["outside_scope"]:
        say("  add these to the task's paths if they belong to it, then: "
            f"dispatcher.py run {task_path} --verify-only")
    return 0 if not problems else 1


# ---------- review ----------

REVIEW_FOOTER = """
# How to review
- The work is on branch `{branch}` in this worktree. See it with `git diff origin/main...HEAD` (use `--stat`
  first, then per file) and `git log origin/main..HEAD`. Read surrounding code where needed.
- The dispatcher already ran the full test suite and it passed; do not run tests or change files.
- Check against the spec(s) above and AGENTS.md rules: correctness, missing tests, security (secrets and
  user-stated values never logged or returned), scope creep, code that does not match the surrounding style.
- If the work fixes a bug (the spec says kind: bug, or a fix you ask for is a bug), name the guard: the test or
  check that fails without the fix. A bug fix without one is a real problem; ask for it in ## Fixes.
- Only real problems. No style nits unless they hide a bug. Do not ask for things the spec puts out of scope.

Your final message must start with exactly one line:
VERDICT: approve
or
VERDICT: changes
Then, for `changes`, a section `## Fixes` with a numbered list. Each item names the file(s) and says precisely
what to change and which test proves it; a cheaper model will implement the list without asking questions.
Then a short `## Notes` section (what is good, accepted trade-offs). Keep it under ~60 lines.
"""


def task_specs(task_id):
    """Original spec first, then follow-up rounds, as (round_name, meta, body)."""
    rows = [(p, m, b) for p, m, b in queue_tasks() if (m.get("id") or p.stem) == task_id]
    rows.sort(key=lambda r: (r[0].stem != task_id, r[0].stem))
    return [(p.stem, m, b) for p, m, b in rows]


def next_fix_path(task_id):
    n = 1
    while (QUEUE / f"{task_id}-fix{n}.md").exists():
        n += 1
    return QUEUE / f"{task_id}-fix{n}.md", n


def review_task(task_id, model, write_fix):
    specs = task_specs(task_id)
    if not specs:
        say(f"{task_id}: no task file in the queue")
        return None
    wt, branch = WT_BASE / task_id, f"task/{task_id}"
    if not wt.exists():
        say(f"{task_id}: no worktree, nothing to review")
        return None
    _, dirty = git("status", "--porcelain", cwd=wt)
    if dirty:
        say(f"{task_id}: uncommitted changes; run `run ... --verify-only` first")
        return None

    _, full_sha = git("rev-parse", "HEAD", cwd=wt)
    ci, failed = ci_status(wt, full_sha)
    if ci != "success":
        say(f"{task_id}: CI is {ci}" + (f" ({', '.join(failed)})" if failed else "") +
            "; fix CI first (run the task again or --verify-only)")
        return f"ci-{ci}"

    base_meta = specs[0][1]
    _, role_body = parse_front_matter(ROLES / "reviewer.md")
    spec_text = "\n\n".join(f"## Spec: {name}\n\n{body}" for name, _, body in specs)
    prompt = f"{role_body}\n\n# Task {task_id}: {base_meta.get('title', '')}\n\n{spec_text}\n" + \
             REVIEW_FOOTER.format(branch=branch)

    say(f"review {task_id}")
    review_meta = {"model": model} if model else {}
    info = run_claude(task_id, "reviewer", review_meta, prompt, wt)
    text = info["summary"].strip()
    m = re.search(r"VERDICT:\s*(approve|changes)", text, re.IGNORECASE)
    verdict = m.group(1).lower() if m and not info["is_error"] else "unknown"

    (STATE / "reviews").mkdir(parents=True, exist_ok=True)
    review_file = STATE / "reviews" / f"{task_id}-{stamp()}.md"
    review_file.write_text(text, encoding="utf-8")

    comment_url = None
    if verdict != "unknown":
        body = (f"**Sonnet review ({info['model']}): {verdict}**\n\n{text}\n\n---\n"
                f"Review cost ${info['cost_usd'] or 0:.2f} · {info['num_turns']} turns\n\n"
                "🤖 Generated with [Claude Code](https://claude.com/claude-code)")
        with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False, encoding="utf-8") as f:
            f.write(body)
            body_file = f.name
        try:
            comment_url = pr_comment(branch, wt, body_file)
        finally:
            os.unlink(body_file)

    fix_path = None
    if verdict == "changes" and write_fix:
        fix_path, n = next_fix_path(task_id)
        fix_meta = {k: v for k, v in base_meta.items() if k not in ("model", "max_turns", "timeout_min")}
        fix_meta.update({"id": task_id, "model": "haiku", "max_turns": "50", "timeout_min": "40"})
        fixes = text.split("## Fixes", 1)[-1].split("## Notes", 1)[0].strip() if "## Fixes" in text else text
        fix_body = (f"## Review round {n} (reviewer, {info['model']})\n"
                    "This worktree already holds the earlier rounds of this task (committed on this branch). "
                    "Make these changes on top of them; keep everything else as it is.\n\n"
                    f"{fixes}\n\nIn your final message, list only what changed in this round.")
        fix_path.write_text(front_matter_text(fix_meta) + "\n" + fix_body + "\n", encoding="utf-8")

    _, sha = git("rev-parse", "--short", "HEAD", cwd=wt)
    append_run(run_entry(task_id, f"review-{stamp()}", "review", info, group=base_meta.get("group"),
                         branch=branch, commit=sha, verdict=verdict, pr=comment_url,
                         review=str(review_file.relative_to(ROOT)),
                         fix_task=str(fix_path.relative_to(ROOT)) if fix_path else None))
    say(f"{task_id}: {verdict}" + (f" -> next: {fix_path.relative_to(ROOT)}" if fix_path else ""))
    return verdict


def cmd_review(argv):
    ap = argparse.ArgumentParser(prog="dispatcher.py review", description="Review a task group with Sonnet.")
    ap.add_argument("target", help="group (e.g. 3i) or task id")
    ap.add_argument("--model", default=None, help="override the reviewer model (default from roles/reviewer.md)")
    ap.add_argument("--no-fix-task", action="store_true", help="do not write the next fix task file")
    args = ap.parse_args(argv)

    tasks = queue_tasks()
    ids = sorted({(m.get("id") or p.stem) for p, m, _ in tasks if m.get("group") == args.target})
    if not ids:
        ids = [args.target]
    say(f"reviewing {len(ids)} task(s): {', '.join(ids)}")
    verdicts = {tid: review_task(tid, args.model, not args.no_fix_task) for tid in ids}
    say("verdicts: " + ", ".join(f"{k}={v}" for k, v in verdicts.items()))
    return 0 if all(v == "approve" for v in verdicts.values()) else 1


# ---------- group (parallel builds) ----------

def pending_rounds(group):
    """Per task id in the group: the first task file (original, then fix1, fix2, ...) without a build run yet."""
    built = {(r.get("task"), r.get("round")) for r in read_runs() if r.get("kind") == "build"}
    by_id = {}
    for p, m, _ in queue_tasks():
        if m.get("group") == group:
            by_id.setdefault(m.get("id") or p.stem, []).append(p)
    out = []
    for tid, paths in sorted(by_id.items()):
        paths.sort(key=lambda p: (p.stem != tid, len(p.stem), p.stem))
        todo = [p for p in paths if (tid, p.stem) not in built]
        if todo:
            out.append(todo[0])
    return out


def cmd_group(argv):
    ap = argparse.ArgumentParser(prog="dispatcher.py group", description="Run the next round of every task in a group in parallel.")
    ap.add_argument("group")
    ap.add_argument("--stagger", type=int, default=20, help="seconds between starts (git locks)")
    args = ap.parse_args(argv)

    todo = pending_rounds(args.group)
    if not todo:
        say(f"group {args.group}: nothing pending")
        return 0
    for p in todo:
        meta, body = parse_front_matter(p)
        errors, warnings = check_task(meta, body)
        for w in warnings:
            say(f"warning: {p.name}: {w}")
        for e in errors:
            say(f"error: {p.name}: {e}")
        if errors:
            say(f"group {args.group}: not started; fix the task file first")
            return 2
    say(f"group {args.group}: starting {', '.join(p.stem for p in todo)}")
    (STATE / "logs").mkdir(parents=True, exist_ok=True)
    procs = []
    for i, p in enumerate(todo):
        if i:
            time.sleep(args.stagger)
        log = STATE / "logs" / f"{p.stem}-{stamp()}-dispatch.txt"
        f = log.open("w", encoding="utf-8")
        proc = subprocess.Popen([sys.executable, str(Path(__file__).resolve()), "run", str(p)], cwd=str(ROOT),
                                stdout=f, stderr=subprocess.STDOUT, text=True)
        procs.append((p, proc, f, log))
        say(f"  started {p.stem} (log {log.relative_to(ROOT)})")
    failed = 0
    for p, proc, f, log in procs:
        proc.wait()
        f.close()
        lines = log.read_text(encoding="utf-8", errors="replace").splitlines()
        status = next((ln for ln in reversed(lines) if "status:" in ln), "(no status line)")
        say(f"{p.stem}: {status.split('] ', 1)[-1]}")
        for ln in lines[lines.index(status) + 1:] if status in lines else []:
            if ln.strip().startswith("[") and " - " in ln:
                say(f"    {ln.split('] ', 1)[-1].strip()}")
        failed += proc.returncode != 0
    say(f"group {args.group}: {len(procs) - failed} ok, {failed} need attention")
    return 0 if not failed else 1


# ---------- sync (merge main into a task branch) ----------

CONFLICT_MARKER = re.compile(r"^(<{7}|={7}|>{7})( |$)", re.MULTILINE)

RESOLVE_PROMPT = """{role_body}

# Resolve merge conflicts for task {task_id}

`origin/main` was merged into this task branch (`{branch}`) and these files have conflicts:
{files}

Other tasks were merged to main meanwhile; they mostly add entries to the same lists (route registrations, imports, AGENTS.md rows,
test lists). Resolve every conflict by keeping BOTH sides'
changes, in a sensible order, so that this task's work and main's work both remain. Do not change anything else.
{scope}Remove every conflict marker. Then run the targeted tests for the conflicted areas (e.g. `go build ./...`,
`npm --prefix ui run build` for ui files) until they pass. No git commands; the dispatcher commits.
Final message: one line per file saying how you resolved it.
"""


def sync_task(task_id, wait_ci=True):
    specs = task_specs(task_id)
    wt, branch = WT_BASE / task_id, f"task/{task_id}"
    if not specs or not wt.exists():
        say(f"{task_id}: no task file or worktree")
        return "skipped"
    meta = dict(specs[0][1])
    meta["verify"] = specs[-1][1].get("verify") or meta.get("verify")   # the newest round's verify list
    _, dirty = git("status", "--porcelain", cwd=wt)
    if dirty:
        say(f"{task_id}: uncommitted changes (or a merge in progress); finish or clean that first")
        return "dirty"
    git("fetch", "origin", "--quiet")
    if git("merge-base", "--is-ancestor", "origin/main", "HEAD", cwd=wt, check=False)[0] == 0:
        say(f"{task_id}: already up to date with origin/main")
        return "up-to-date"

    rc, out, err = run(["git", "merge", "--no-edit", "origin/main"], wt)
    worker, files = None, []
    if rc != 0:
        _, conflicted = git("diff", "--name-only", "--diff-filter=U", cwd=wt)
        files = [f for f in conflicted.splitlines() if f]
        if not files:
            git("merge", "--abort", cwd=wt, check=False)
            say(f"{task_id}: merge failed:\n{tail(err or out)}")
            return "merge-failed"
        say(f"{task_id}: conflicts in {', '.join(files)}; asking the worker to resolve")
        _, role_body = parse_front_matter(ROLES / "coder.md")
        # the conflicted files are in scope too: the worker must resolve them, whatever the task's paths
        prompt = RESOLVE_PROMPT.format(role_body=role_body, task_id=task_id, branch=branch,
                                       files="\n".join(f"- `{f}`" for f in files),
                                       scope=scope_text((meta.get("paths") or []) + files))
        worker = run_claude(task_id, "coder", {"model": "haiku", "max_turns": "40", "timeout_min": "30"}, prompt, wt)
        left = [f for f in files if (wt / f).exists() and
                CONFLICT_MARKER.search((wt / f).read_text(encoding="utf-8", errors="replace"))]
        if worker["is_error"] or left:
            say(f"{task_id}: conflicts not resolved ({', '.join(left) or worker['terminal_reason']}); "
                "the merge is left in progress in the worktree")
            append_run(run_entry(task_id, f"sync-{stamp()}", "sync", worker, group=meta.get("group"),
                                 branch=branch, status="needs_attention", conflicts=files, unresolved=left))
            return "unresolved"
        git("add", "-A", cwd=wt)
        git("commit", "--no-edit", "-q", cwd=wt)
        say(f"{task_id}: conflicts resolved and committed")
    else:
        say(f"{task_id}: merged origin/main cleanly")

    checks = verify(wt, meta.get("verify") or [])
    problems = [f"verify failed: {c['command']}" for c in checks if not c["ok"]]
    pr_url, ci = None, None
    if not problems:
        note = (f"Merged `origin/main` into this branch; conflicts resolved by the worker in: "
                f"{', '.join(files)}.\n\n{worker['summary'].strip()}" if files else
                "Merged `origin/main` into this branch (no conflicts).")
        pr_url = push_and_pr(meta, task_id, wt, branch, pr_body(note, worker, checks))
        if pr_url and wait_ci:
            _, full_sha = git("rev-parse", "HEAD", cwd=wt)
            ci, failed = wait_for_ci(wt, full_sha)
            if ci != "success":
                problems.append(f"CI {ci}" + (f": {', '.join(failed)}" if failed else ""))
    _, sha = git("rev-parse", "--short", "HEAD", cwd=wt)
    status = "ok" if not problems else "needs_attention"
    append_run(run_entry(task_id, f"sync-{stamp()}", "sync", worker or {}, group=meta.get("group"), branch=branch,
                         commit=sha, pr=pr_url, ci=ci, status=status, problems=problems, conflicts=files,
                         verify_ok=sum(c["ok"] for c in checks), verify_total=len(checks)))
    say(f"{task_id}: sync {status} @ {sha}")
    for p in problems:
        say(f"  - {p}")
    return status


def cmd_sync(argv):
    ap = argparse.ArgumentParser(prog="dispatcher.py sync", description="Merge origin/main into task branches.")
    ap.add_argument("target", help="group or task id")
    ap.add_argument("--no-ci-wait", action="store_true")
    args = ap.parse_args(argv)
    ids = sorted({(m.get("id") or p.stem) for p, m, _ in queue_tasks() if m.get("group") == args.target}) or [args.target]
    results = {}
    for tid in ids:
        lock = acquire_lock(tid)
        try:
            results[tid] = sync_task(tid, not args.no_ci_wait)
        finally:
            release_lock(lock)
    say("sync: " + ", ".join(f"{k}={v}" for k, v in results.items()))
    return 0 if all(v in ("ok", "up-to-date", "skipped") for v in results.values()) else 1


# ---------- merge (squash with the task's cost in the commit) ----------

MERGE_CI_POLLS = 30   # 10 min at one check every 20 s, like wait_for_ci


def merge_gate(states, max_polls=MERGE_CI_POLLS):
    """Decide from the successive ci_status results so far: "merge", "stop" or "wait".

    A failure stops at once. pending and none wait (the checks may not have appeared yet). Once the poll limit is
    reached, anything but success stops.
    """
    if "failure" in states:
        return "stop"
    if states and states[-1] == "success":
        return "merge"
    if len(states) >= max_polls:
        return "stop"
    return "wait"


def wait_for_merge_ci(sha, sleep=time.sleep):
    """Poll CI for a PR head until merge_gate decides; returns (decision, last state, failed names)."""
    states = []
    say(f"waiting for CI on {sha}")
    while True:
        state, failed = ci_status(ROOT, sha)
        states.append(state)
        decision = merge_gate(states)
        if decision != "wait":
            return decision, state, failed
        sleep(20)


def same_commit(head_sha, short_sha):
    """True when a short commit (as runs.jsonl records it) names the full head commit."""
    return bool(short_sha) and bool(head_sha) and head_sha.lower().startswith(short_sha.lower())


def review_gate(entries, head_sha):
    """Decide from one task's runs.jsonl entries whether its PR head may merge: (ok, reason).

    The newest review must approve, and either be on the head commit, or the head must be that commit plus only
    sync merges of origin/main recorded after the review (the last one producing the head). Any other commit made
    after the review (a fix round, a build) means the head was never reviewed.
    """
    reviews = [i for i, e in enumerate(entries) if e.get("kind") == "review"]
    if not reviews:
        return False, "not merging: no review of this task yet; review the current head first"
    last = reviews[-1]
    verdict, reviewed = entries[last].get("verdict"), entries[last].get("commit") or ""
    if verdict != "approve":
        return False, f"not merging: the newest review is {verdict} on {reviewed}; review the current head first"
    if same_commit(head_sha, reviewed):
        return True, "reviewed on the head commit"
    later = entries[last + 1:]
    synced = any(e.get("kind") == "sync" and same_commit(head_sha, e.get("commit")) for e in later)
    unreviewed_change = any(e.get("kind") != "sync" and e.get("commit") and not same_commit(reviewed, e.get("commit"))
                            for e in later)
    if synced and not unreviewed_change:
        return True, "reviewed, then only origin/main was merged in"
    return False, f"not merging: the newest review is {verdict} on {reviewed}; review the current head first"


def cmd_merge(argv):
    ap = argparse.ArgumentParser(prog="dispatcher.py merge",
                                 description="Squash-merge a task's PR (CI must be green) with its cost in the commit.")
    ap.add_argument("task", help="task id (branch task/<id>)")
    ap.add_argument("--force-unreviewed", action="store_true",
                    help="skip the review check (docs-only emergencies)")
    args = ap.parse_args(argv)
    task_id, branch = args.task, f"task/{args.task}"

    rc, out, err = run([need("gh"), "pr", "view", branch, "--json", "number,title,state,headRefOid"], ROOT)
    if rc != 0:
        sys.exit(f"[dispatcher] no PR for {branch}:\n{tail(err)}")
    pr = json.loads(out)
    if pr.get("state") != "OPEN":
        sys.exit(f"[dispatcher] PR #{pr.get('number')} is {pr.get('state')}")
    if args.force_unreviewed:
        say(f"WARNING: --force-unreviewed: merging {branch} without the review check")
    else:
        ok, reason = review_gate([e for e in read_runs() if e.get("task") == task_id], pr["headRefOid"])
        if not ok:
            sys.exit(f"[dispatcher] {reason}")
    # a just-pushed commit often shows no checks yet (or still runs): wait for them, stop on failure
    decision, ci, failed = wait_for_merge_ci(pr["headRefOid"])
    if decision != "merge":
        sys.exit(f"[dispatcher] CI is {ci}" + (f" ({', '.join(failed)})" if failed else "") + "; not merging")

    body = "\n".join(cost_lines(task_id) + ["", "Co-Authored-By: Claude <noreply@anthropic.com>"])
    with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False, encoding="utf-8") as f:
        f.write(body)
        body_file = f.name
    try:
        # Slack shows PR comments but not the squash commit's message: post the cost as a comment first.
        total, tokens, parts = task_costs(task_id)
        detail = " · ".join(f"{k}: {m} ${c:.2f}" + (f" ({n})" if n > 1 else "")
                            for (k, m), (c, n) in sorted(parts.items()))
        comment = (f"💰 Task cost before merge: **${total:.2f}** ({detail or 'no recorded runs'}) · "
                   f"{tokens / 1e6:.1f}M tokens. Architect (Claude subscription) not included.")
        run([need("gh"), "pr", "comment", branch, "--body", comment], ROOT)
        run([need("gh"), "pr", "ready", branch], ROOT)
        rc, out, err = run([need("gh"), "pr", "merge", branch, "--squash", "--delete-branch",
                            "--subject", f"{pr['title']} (#{pr['number']})", "--body-file", body_file], ROOT)
    finally:
        os.unlink(body_file)
    if rc != 0:
        sys.exit(f"[dispatcher] merge failed:\n{tail(err or out)}")
    git("switch", "main", check=False)
    git("pull", "--ff-only", "--quiet")
    _, sha = git("rev-parse", "--short", "HEAD")
    total, tokens, _ = task_costs(task_id)
    append_run({"ts": now_iso(), "task": task_id, "round": f"merge-{stamp()}", "kind": "merge", "commit": sha,
                "pr": pr["number"], "task_cost_usd": round(total, 4), "task_tokens": tokens, "status": "ok"})
    say(f"merged #{pr['number']} -> main {sha} (task cost ${total:.2f}, {tokens / 1e6:.1f}M tokens)")
    return 0


# ---------- runs ----------

def cmd_runs(argv):
    target = argv[0] if argv else None
    rows = [r for r in read_runs() if not target or r.get("task") == target or r.get("group") == target]
    total, tokens = 0.0, 0
    for r in rows:
        cost = r.get("cost_usd") or 0
        total += cost
        tokens += r.get("tokens_total") or 0
        extra = r.get("verdict") or r.get("status") or ""
        print(f"{r['ts'][:16]}  {r['task']:<16} {r['round']:<28} {r['kind']:<6} {str(r.get('model') or '-'):<7} "
              f"${cost:>5.2f}  {(r.get('tokens_total') or 0) / 1e6:>5.1f}M  {r.get('commit') or '':<8} {extra}")
    print(f"{len(rows)} runs, ${total:.2f}, {tokens / 1e6:.1f}M tokens")
    return 0


# ---------- backup of .workers/ to branch workers-state ----------

BACKUP_BRANCH = "workers-state"
BACKUP_MAX_BYTES = 5 * 1024 * 1024
BACKUP_TIMEOUT = 120
NO_BACKUP_COMMANDS = ("runs", "check", "deploy")


class BackupError(Exception):
    pass


def backup_files(state):
    """The files to keep as (relative posix path, path), and a warning for each big file skipped."""
    found = []
    if (state / "queue").is_dir():
        found += sorted(p for p in (state / "queue").glob("*.md") if p.is_file())
    for sub in ("done", "reviews"):
        if (state / sub).is_dir():
            found += sorted(p for p in (state / sub).rglob("*") if p.is_file())
    found += [state / name for name in ("runs.jsonl", "deploy.json") if (state / name).is_file()]
    files, warnings = [], []
    for path in found:
        rel = path.relative_to(state).as_posix()
        if path.stat().st_size > BACKUP_MAX_BYTES:
            warnings.append(f"backup: warning: skipped {rel} (over 5 MB)")
        else:
            files.append((rel, path))
    return files, warnings


def _git_ok(res, what):
    rc, out, err = res
    if rc != 0:
        raise BackupError(f"{what}: {tail(err, 1) or f'exit {rc}'}")
    return out.strip()


def backup_parent(root):
    """origin/workers-state if it exists, else the local workers-state ref, else None."""
    for ref in (f"refs/remotes/origin/{BACKUP_BRANCH}", f"refs/heads/{BACKUP_BRANCH}"):
        rc, out, _ = run(["git", "rev-parse", "--verify", "--quiet", ref], root)
        if rc == 0:
            return out.strip()
    return None


def write_commit(root, env, tree, parent, count):
    args = ["commit-tree", tree] + (["-p", parent] if parent else [])
    args += ["-m", f"{BACKUP_BRANCH} {now_iso()}: {count} files"]
    commit = _git_ok(run(["git", *args], root, env=env), "commit-tree")
    _git_ok(run(["git", "update-ref", f"refs/heads/{BACKUP_BRANCH}", commit], root), "update-ref")
    return commit


def backup_workers(root=ROOT, push=True):
    """Copy .workers/ state to branch workers-state. Returns (rc, lines); rc 1 only when .workers/ is missing.

    Uses a temporary index (GIT_INDEX_FILE), so the repo's index, working tree and branches stay as they were.
    """
    state = root / ".workers"
    if not state.is_dir():
        return 1, [f"backup: {state} not found"]
    files, lines = backup_files(state)
    count = len(files)
    tmp = tempfile.mkdtemp(prefix="workers-backup-")
    try:
        env = dict(os.environ, GIT_INDEX_FILE=str(Path(tmp) / "index"), GIT_TERMINAL_PROMPT="0")
        run(["git", "fetch", "--quiet", "origin", BACKUP_BRANCH], root, timeout=BACKUP_TIMEOUT, env=env)
        for rel, path in files:
            sha = _git_ok(run(["git", "hash-object", "-w", str(path)], root, env=env), f"hash-object {rel}")
            _git_ok(run(["git", "update-index", "--add", "--cacheinfo", f"100644,{sha},{rel}"], root, env=env),
                    f"update-index {rel}")
        tree = _git_ok(run(["git", "write-tree"], root, env=env), "write-tree")
        parent = backup_parent(root)
        if parent and _git_ok(run(["git", "rev-parse", f"{parent}^{{tree}}"], root), "rev-parse") == tree:
            return 0, lines + ["backup: no changes"]
        commit = write_commit(root, env, tree, parent, count)
        if not push:
            return 0, lines + [f"backup: {count} files, commit {commit[:7]}, not pushed: --no-push"]
        reason = ""
        for attempt in (1, 2):
            rc, _, err = run(["git", "push", "--quiet", "origin", BACKUP_BRANCH], root, timeout=BACKUP_TIMEOUT, env=env)
            if rc == 0:
                return 0, lines + [f"backup: {count} files, commit {commit[:7]}, pushed"]
            reason = tail(err, 1) or f"exit {rc}"
            if attempt == 1:  # rejected (someone pushed first): refetch and commit on the new parent, once more
                run(["git", "fetch", "--quiet", "origin", BACKUP_BRANCH], root, timeout=BACKUP_TIMEOUT, env=env)
                commit = write_commit(root, env, tree, backup_parent(root), count)
        return 0, lines + [f"backup: {count} files, commit {commit[:7]}, not pushed: {reason}"]
    except BackupError as e:
        return 0, lines + [f"backup: failed: {e}"]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def cmd_backup(argv):
    ap = argparse.ArgumentParser(prog="dispatcher.py backup", description="Copy .workers/ state to branch workers-state.")
    ap.add_argument("--no-push", action="store_true", help="update the local branch only")
    args = ap.parse_args(argv)
    rc, lines = backup_workers(ROOT, push=not args.no_push)
    for line in lines:
        print(line)
    return rc


def auto_backup():
    """The backup after a dispatcher command. A failure is a warning, never the command's exit code."""
    if os.environ.get("HYSHYS_WORKERS_NO_BACKUP") == "1":
        return
    try:
        _, lines = backup_workers(ROOT)
    except Exception as e:  # noqa: BLE001 - a backup must never fail the command
        lines = [f"backup: warning: {e}"]
    for line in lines:
        say(line)


def main():
    argv = sys.argv[1:]
    if argv and argv[0] == "backup":
        return cmd_backup(argv[1:])
    try:
        return dispatch(argv)
    finally:
        if not (argv and argv[0] in NO_BACKUP_COMMANDS):
            auto_backup()


def dispatch(argv):
    if argv and argv[0] == "review":
        return cmd_review(argv[1:])
    if argv and argv[0] == "runs":
        return cmd_runs(argv[1:])
    if argv and argv[0] == "group":
        return cmd_group(argv[1:])
    if argv and argv[0] == "sync":
        return cmd_sync(argv[1:])
    if argv and argv[0] == "merge":
        return cmd_merge(argv[1:])
    if argv and argv[0] == "check":
        return cmd_check(argv[1:])
    if argv and argv[0] == "run":
        argv = argv[1:]
    return cmd_run(argv)


if __name__ == "__main__":
    sys.exit(main())
