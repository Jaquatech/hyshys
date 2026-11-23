"""Unit tests for tools/workers/dispatcher.py: task checks and front matter parsing.

No network, no git, no Claude. Run from the repo root:
  python -I -m unittest discover -s tools/workers -p "test_*.py"
"""
import contextlib
import importlib.util
import io
import json
import subprocess
import tempfile
import unittest
import unittest.mock
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("dispatcher", HERE / "dispatcher.py")
dispatcher = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(dispatcher)

TEMPLATE = HERE / "task-template.md"

SECTIONS = """## Goal
Do the thing.

## Behaviour
Exact rules.

## Tests
Test classes.

## Out of scope
Nothing else.
"""

GUARD = """## Regression guard
Bug: X happened. Guard: FooTests.Bar_does_not_happen fails without the fix.

"""


def task_text(front, body):
    return "---\n" + front + "\n---\n" + body


class CheckTaskTests(unittest.TestCase):
    def test_full_feature_task_has_no_errors_and_no_warnings(self):
        meta = {"kind": "feature", "id": "x"}
        self.assertEqual(dispatcher.check_task(meta, SECTIONS), ([], []))

    def test_missing_out_of_scope_is_one_warning_and_no_error(self):
        body = SECTIONS.split("## Out of scope")[0]
        errors, warnings = dispatcher.check_task({"kind": "feature"}, body)
        self.assertEqual(errors, [])
        self.assertEqual(warnings, ["missing section: ## Out of scope"])

    def test_bug_with_filled_regression_guard_has_no_error(self):
        body = SECTIONS.replace("## Out of scope", GUARD + "## Out of scope")
        self.assertEqual(dispatcher.check_task({"kind": "bug"}, body), ([], []))

    def test_bug_without_regression_guard_is_an_error(self):
        errors, _ = dispatcher.check_task({"kind": "bug"}, SECTIONS)
        self.assertEqual(errors, ["kind: bug needs a ## Regression guard section that names a test or check"])

    def test_bug_with_empty_regression_guard_is_an_error(self):
        body = SECTIONS.replace("## Out of scope", "## Regression guard\n\n## Out of scope")
        errors, _ = dispatcher.check_task({"kind": "bug"}, body)
        self.assertEqual(errors, ["kind: bug needs a ## Regression guard section that names a test or check"])

    def test_unknown_kind_is_an_error(self):
        errors, _ = dispatcher.check_task({"kind": "hotfix"}, SECTIONS)
        self.assertEqual(errors, ["kind must be feature, bug or chore"])

    def test_review_round_body_gets_no_checks(self):
        body = "## Review round 1 (reviewer, sonnet)\nFix the thing.\n"
        self.assertEqual(dispatcher.check_task({"kind": "bug"}, body), ([], []))

    def test_headings_match_exactly_and_case_sensitively(self):
        body = SECTIONS.replace("## Goal", "## goal")
        _, warnings = dispatcher.check_task({"kind": "feature"}, body)
        self.assertEqual(warnings, ["missing section: ## Goal"])

    def test_check_command_exits_1_for_a_bug_without_guard(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "bug.md"
            path.write_text(task_text('id: b\nkind: bug', SECTIONS), encoding="utf-8")
            with contextlib.redirect_stdout(io.StringIO()) as out:
                code = dispatcher.cmd_check([str(path)])
            self.assertEqual(code, 1)
            self.assertIn("error: kind: bug needs a ## Regression guard", out.getvalue())

    def test_check_command_exits_0_for_a_feature(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "feature.md"
            path.write_text(task_text('id: f\nkind: feature', SECTIONS), encoding="utf-8")
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(dispatcher.cmd_check([str(path)]), 0)


class FrontMatterTests(unittest.TestCase):
    def parse(self, front):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "task.md"
            path.write_text(task_text(front, "## Goal\nx\n"), encoding="utf-8")
            return dispatcher.parse_front_matter(path)[0]

    def test_empty_list_parses_to_empty_list(self):
        self.assertEqual(self.parse("setup: []")["setup"], [])

    def test_empty_list_with_inline_comment_parses_to_empty_list(self):
        self.assertEqual(self.parse("setup: []   # optional: commands run before the worker")["setup"], [])

    def test_paths_empty_list_parses_to_empty_list(self):
        self.assertEqual(self.parse("paths: []")["paths"], [])

    def test_inline_comment_is_dropped_from_scalars(self):
        meta = self.parse("kind: bug   # feature | bug | chore")
        self.assertEqual(meta["kind"], "bug")

    def test_quoted_value_keeps_its_hash(self):
        self.assertEqual(self.parse('title: "Task 5: fix #12"')["title"], "Task 5: fix #12")

    def test_real_template_parses_with_empty_setup_and_list_keys(self):
        meta, _ = dispatcher.parse_front_matter(TEMPLATE)
        self.assertEqual(meta["setup"], [])
        for key in ("paths", "setup", "verify"):
            self.assertIsInstance(meta[key], list, key)
        self.assertEqual(meta["kind"], "feature")
        self.assertEqual(dispatcher.check_task(meta, dispatcher.parse_front_matter(TEMPLATE)[1]), ([], []))


class FixRoundCheckTests(unittest.TestCase):
    FIX = "## Fix round 1 (architect): the test name was wrong\nRename it.\n"

    def test_fix_round_gets_no_section_warnings(self):
        self.assertEqual(dispatcher.check_task({"kind": "feature"}, self.FIX), ([], []))

    def test_fix_round_of_a_bug_without_regression_guard_is_an_error(self):
        errors, warnings = dispatcher.check_task({"kind": "bug"}, self.FIX)
        self.assertEqual(errors, ["kind: bug needs a ## Regression guard section that names a test or check"])
        self.assertEqual(warnings, [])

    def test_fix_round_of_a_bug_with_regression_guard_is_clean(self):
        body = self.FIX + "\n" + GUARD
        self.assertEqual(dispatcher.check_task({"kind": "bug"}, body), ([], []))


class BuildPromptTests(unittest.TestCase):
    def build(self, paths=None):
        return dispatcher.build_prompt("t1", "task/t1", "ROLE", "## Goal\nx", paths)

    def test_prompt_lists_every_path_and_the_stop_rule(self):
        prompt = self.build(["src/Lynx.Engine/", "tests/Lynx.Engine.Tests/"])
        self.assertIn("You may change only files under these paths", prompt)
        self.assertIn("  - src/Lynx.Engine/\n", prompt)
        self.assertIn("  - tests/Lynx.Engine.Tests/\n", prompt)
        self.assertIn("If the task needs a file outside them, do not edit it: stop and name the file and why", prompt)

    def test_no_paths_gives_no_scope_section(self):
        for paths in (None, []):
            prompt = self.build(paths)
            self.assertNotIn("You may change only", prompt)
            self.assertNotIn("stop and name the file", prompt)
            self.assertIn("Work only inside this folder.", prompt)

    def test_resolver_prompt_names_the_conflicted_files_as_in_scope(self):
        scope = dispatcher.scope_text(["src/A/", "AGENTS.md"])
        prompt = dispatcher.RESOLVE_PROMPT.format(role_body="ROLE", task_id="t1", branch="task/t1",
                                                  files="- `AGENTS.md`", scope=scope)
        self.assertIn("  - AGENTS.md\n", prompt)
        self.assertIn("  - src/A/\n", prompt)


class MergeGateTests(unittest.TestCase):
    def test_none_then_pending_then_success_merges(self):
        self.assertEqual(dispatcher.merge_gate(["none"]), "wait")
        self.assertEqual(dispatcher.merge_gate(["none", "pending"]), "wait")
        self.assertEqual(dispatcher.merge_gate(["none", "pending", "success"]), "merge")

    def test_failure_stops_at_once(self):
        self.assertEqual(dispatcher.merge_gate(["failure"]), "stop")
        self.assertEqual(dispatcher.merge_gate(["pending", "failure"]), "stop")

    def test_pending_until_the_limit_stops(self):
        limit = dispatcher.MERGE_CI_POLLS
        self.assertEqual(dispatcher.merge_gate(["pending"] * (limit - 1)), "wait")
        self.assertEqual(dispatcher.merge_gate(["pending"] * limit), "stop")
        self.assertEqual(dispatcher.merge_gate(["none"] * limit), "stop")

    def test_wait_for_merge_ci_follows_the_sequence_and_sleeps_between_polls(self):
        seen = [("none", []), ("pending", []), ("success", [])]
        slept = []
        original = dispatcher.ci_status
        dispatcher.ci_status = lambda root, sha: seen.pop(0)
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                decision, state, failed = dispatcher.wait_for_merge_ci("abc", sleep=slept.append)
        finally:
            dispatcher.ci_status = original
        self.assertEqual((decision, state, failed), ("merge", "success", []))
        self.assertEqual(slept, [20, 20])


HEAD = "0123456789abcdef0123456789abcdef01234567"


def review(verdict, commit, **extra):
    return {"kind": "review", "task": "t", "verdict": verdict, "commit": commit, **extra}


def sync(commit):
    return {"kind": "sync", "task": "t", "commit": commit, "status": "ok"}


def build(commit):
    return {"kind": "build", "task": "t", "commit": commit, "status": "ok"}


class ReviewGateTests(unittest.TestCase):
    def test_approve_on_head_merges(self):
        ok, _ = dispatcher.review_gate([build("aaaaaaa"), review("approve", "0123456")], HEAD)
        self.assertTrue(ok)

    def test_changes_on_head_stops_with_the_verdict_and_commit(self):
        ok, reason = dispatcher.review_gate([review("changes", "0123456")], HEAD)
        self.assertFalse(ok)
        self.assertEqual(reason, "not merging: the newest review is changes on 0123456; review the current head first")

    def test_approve_on_an_older_commit_then_a_later_commit_stops(self):
        entries = [review("approve", "aaaaaaa"), build("0123456")]
        ok, reason = dispatcher.review_gate(entries, HEAD)
        self.assertFalse(ok)
        self.assertEqual(reason, "not merging: the newest review is approve on aaaaaaa; review the current head first")

    def test_approve_then_sync_to_head_merges(self):
        ok, _ = dispatcher.review_gate([review("approve", "aaaaaaa"), sync("0123456")], HEAD)
        self.assertTrue(ok)

    def test_sync_to_head_after_a_later_build_stops(self):
        entries = [review("approve", "aaaaaaa"), build("bbbbbbb"), sync("0123456")]
        ok, _ = dispatcher.review_gate(entries, HEAD)
        self.assertFalse(ok)

    def test_no_review_stops(self):
        ok, reason = dispatcher.review_gate([build("0123456"), sync("0123456")], HEAD)
        self.assertFalse(ok)
        self.assertIn("no review", reason)

    def test_newest_review_decides_not_an_older_approval(self):
        ok, _ = dispatcher.review_gate([review("approve", "0123456"), review("changes", "0123456")], HEAD)
        self.assertFalse(ok)

    def test_force_unreviewed_merges_with_a_warning(self):
        calls = []

        def fake_run(cmd, cwd, **kw):
            calls.append(cmd)
            if cmd[:3] == ["gh", "pr", "view"]:
                return 0, json.dumps({"number": 7, "title": "T", "state": "OPEN", "headRefOid": HEAD}), ""
            return 0, "", ""

        out = io.StringIO()
        with unittest.mock.patch.object(dispatcher, "run", fake_run), \
                unittest.mock.patch.object(dispatcher, "need", lambda exe: exe), \
                unittest.mock.patch.object(dispatcher, "read_runs", lambda: []), \
                unittest.mock.patch.object(dispatcher, "wait_for_merge_ci",
                                           lambda sha: ("merge", "success", [])), \
                unittest.mock.patch.object(dispatcher, "task_costs", lambda task: (0.0, 0, {})), \
                unittest.mock.patch.object(dispatcher, "git", lambda *a, **k: (0, "abc")), \
                unittest.mock.patch.object(dispatcher, "append_run", lambda entry: None), \
                contextlib.redirect_stdout(out):
            rc = dispatcher.cmd_merge(["t", "--force-unreviewed"])
        self.assertEqual(rc, 0)
        self.assertIn("WARNING: --force-unreviewed", out.getvalue())
        self.assertTrue(any(c[:3] == ["gh", "pr", "merge"] for c in calls))

    def test_cmd_merge_without_an_approving_review_never_calls_gh_merge(self):
        calls = []

        def fake_run(cmd, cwd, **kw):
            calls.append(cmd)
            return 0, json.dumps({"number": 7, "title": "T", "state": "OPEN", "headRefOid": HEAD}), ""

        with unittest.mock.patch.object(dispatcher, "run", fake_run), \
                unittest.mock.patch.object(dispatcher, "need", lambda exe: exe), \
                unittest.mock.patch.object(dispatcher, "read_runs", lambda: [review("changes", "0123456")]), \
                unittest.mock.patch.object(dispatcher, "wait_for_merge_ci",
                                           lambda sha: self.fail("CI must not be waited for")):
            with self.assertRaises(SystemExit) as stop:
                dispatcher.cmd_merge(["t"])
        self.assertIn("not merging: the newest review is changes", str(stop.exception))
        self.assertFalse(any(c[:3] == ["gh", "pr", "merge"] for c in calls))


class WorkerDenialTests(unittest.TestCase):
    """run_claude prints each blocked tool call of a round; a fake worker result stands in for claude."""

    def fake_round(self, denials):
        result = {"is_error": False, "result": "done", "num_turns": 3, "permission_denials": denials}
        meta, _ = dispatcher.parse_front_matter(dispatcher.ROLES / "coder.md")
        out = io.StringIO()
        with tempfile.TemporaryDirectory() as state, \
                unittest.mock.patch.object(dispatcher, "ROOT", Path(state)), \
                unittest.mock.patch.object(dispatcher, "STATE", Path(state) / ".workers"), \
                unittest.mock.patch.object(dispatcher, "need", lambda exe: exe), \
                unittest.mock.patch.object(dispatcher, "run",
                                           lambda *a, **k: (0, json.dumps(result), "")), \
                unittest.mock.patch.dict("os.environ", {"ANTHROPIC_API_KEY": "test"}), \
                contextlib.redirect_stdout(out):
            info = dispatcher.run_claude("t-1", "coder", meta, "prompt", Path(state))
        return info, out.getvalue().splitlines()

    @staticmethod
    def denial(command):
        return {"tool_name": "Bash", "tool_use_id": "x", "tool_input": {"command": command}}

    def test_four_denials_print_four_lines_and_the_status_line(self):
        denials = [self.denial(f"npm --prefix web test -- {i}") for i in range(4)]
        info, lines = self.fake_round(denials)
        self.assertEqual(info["permission_denials"], 4)
        denied = [line for line in lines if "denied: Bash:" in line]
        self.assertEqual(len(denied), 4)
        self.assertTrue(any(line.endswith("4 blocked commands (see the dispatch log)") for line in lines))

    def test_two_denials_print_two_lines_and_no_status_line(self):
        info, lines = self.fake_round([self.denial("npm run build"), self.denial("cat x")])
        self.assertEqual(len([line for line in lines if "denied: Bash:" in line]), 2)
        self.assertFalse(any("blocked commands (see the dispatch log)" in line for line in lines))

    def test_long_commands_are_cut_to_120_characters_and_at_most_ten_lines_print(self):
        denials = [self.denial("x" * 300) for _ in range(12)]
        _, lines = self.fake_round(denials)
        denied = [line for line in lines if "denied: Bash:" in line]
        self.assertEqual(len(denied), 10)
        self.assertEqual(len(denied[0].split("denied: Bash: ", 1)[1]), 120)
        self.assertTrue(any(line.endswith("12 blocked commands (see the dispatch log)") for line in lines))

    def test_input_naming_env_is_not_shown(self):
        _, lines = self.fake_round([self.denial("cat .env")])
        self.assertFalse(any("cat .env" in line for line in lines))
        self.assertTrue(any("(names .env; not shown)" in line for line in lines))


class LineEndingGuardTests(unittest.TestCase):
    """A changed file whose only change is line endings is refused; real changes and new files are not."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.repo = Path(self._tmp.name)
        self.git("init", "-q")
        self.git("config", "core.autocrlf", "false")
        self.git("config", "core.safecrlf", "false")
        self.write("notes.txt", "one\ntwo\nthree\n")
        self.git("add", "notes.txt")
        self.git("-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-q", "-m", "base")

    def tearDown(self):
        self._tmp.cleanup()

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.repo, capture_output=True, text=True, check=True).stdout

    def write(self, name, text):
        (self.repo / name).write_bytes(text.encode("utf-8"))

    def test_crlf_only_change_is_refused_and_the_file_is_named(self):
        self.write("notes.txt", "one\r\ntwo\r\nthree\r\n")
        self.assertEqual(dispatcher.line_ending_only_files(self.repo), ["notes.txt"])

    def test_real_change_with_crlf_is_accepted(self):
        self.write("notes.txt", "one\r\ntwo\r\nthree\r\nfour\r\n")
        self.assertEqual(dispatcher.line_ending_only_files(self.repo), [])

    def test_new_file_is_accepted(self):
        self.write("new.txt", "fresh\r\nlines\r\n")
        self.assertEqual(dispatcher.line_ending_only_files(self.repo), [])


if __name__ == "__main__":
    unittest.main()
