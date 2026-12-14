"""Run with python3 -I -B tests/hermes_one_routing_test.py.

For the real hook + middleware check, use Agent's venv Python with
HERMES_AGENT_TEST_ROOT set to the Agent checkout. No provider is called.
"""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import runpy
import sys
import tempfile
import time
import unittest
from unittest.mock import Mock, patch


ROOT = Path(__file__).resolve().parents[1] / "resources" / "hermes-one-routing"
PLUGIN = runpy.run_path(str(ROOT / "__init__.py"))
BOOTSTRAP = runpy.run_path(str(ROOT / "bootstrap.py"))
TURN = {"session_id": "stored", "turn_id": "turn-1", "platform": "desktop"}
PROMPT = "start 👋\n" + "abc" * 500 + " end"
SKILLS = """## Skills (mandatory)
Before replying, scan the skills below. Load a matching skill with skill_view(name).

<available_skills>
  office: Files
    - pdf: read PDFs
    - sheets: workbooks
  other [names only]: demo, notes
  - solo: title
</available_skills>

Only proceed without loading a skill if genuinely none are relevant to the task."""
SYSTEM = "Preserve prefix.\n" + SKILLS + "\nPreserve suffix."
NAMES = ["read_file", "web_search", "skill_view"]
REQUEST = {
    "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": PROMPT}],
    "tools": [{"type": "function", "function": {"name": name, "parameters": {}}} for name in NAMES],
    "tool_choice": "auto", "parallel_tool_calls": True, "model": "local",
}


def ticket(folder, tools=(), skills=(), session="stored", message=PROMPT, **changes):
    key = hashlib.sha256((session + "\0" + message).encode()).hexdigest()
    path = folder / (key + ".json")
    path.touch(mode=0o600, exist_ok=False)
    path.write_text(json.dumps({"tools": tools, "skills": skills,
                                "expiresAt": int(time.time() * 1000) + 30000, **changes}))
    return path


class PluginTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.hooks = {}
        self.ctx = Mock()
        self.ctx.register_hook.side_effect = self.hooks.__setitem__
        self.ctx.register_middleware.side_effect = self.hooks.__setitem__
        self.has_middleware = Mock(return_value=False)
        with patch.dict(os.environ, HERMES_DESKTOP="1", HERMES_ONE_ROUTE_DIR=temp.name):
            PLUGIN["register"](self.ctx, has_middleware=self.has_middleware)
        self.assertEqual((self.folder / "ready").read_text(), "1")

    def start(self, message=PROMPT, **kwargs):
        self.hooks["pre_llm_call"](user_message=message, **{**TURN, **kwargs})

    def narrow(self, request=REQUEST, **kwargs):
        return self.hooks["llm_request"](request=request, **{**TURN, **kwargs})

    # @lat: [[chat-routing#Turn isolation]]
    def test_one_use_and_turn_scope(self):
        path = ticket(self.folder)
        self.start(PROMPT[:-1])
        self.start(session_id="live")
        self.start(platform="cli")
        self.start(parent_session_id="parent")
        self.assertTrue(path.exists())
        self.ctx.register_middleware.assert_not_called()
        self.start()
        self.assertFalse(path.exists())
        self.assertIsNone(self.narrow(session_id="other"))
        self.assertIsNone(self.narrow(turn_id="other"))
        self.assertIsNone(self.narrow(platform="tui"))
        original = deepcopy(REQUEST)
        result = self.narrow()["request"]
        self.assertEqual(result, {"model": "local", "messages": [
            {"role": "system", "content": "Preserve prefix.\n\nPreserve suffix."},
            {"role": "user", "content": PROMPT}]})
        self.assertEqual(self.narrow()["request"], result)
        self.assertEqual(original, REQUEST)
        self.hooks["on_session_end"](**TURN, interrupted=True)
        self.start()
        self.assertIsNone(self.narrow())

    def test_concurrent_turns_and_one_consumer(self):
        ticket(self.folder, ["read_file"])
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(lambda n: self.start(turn_id=str(n)), range(12)))
        self.assertEqual(sum(bool(self.narrow(turn_id=str(n))) for n in range(12)), 1)
        ticket(self.folder, ["web_search"], session="other")
        self.start(session_id="other")
        result = self.narrow(session_id="other")["request"]
        self.assertEqual(result["tools"], REQUEST["tools"][1:2])
        self.assertEqual(result["tool_choice"], "auto")
        self.ctx.register_middleware.assert_called_once()
        with patch.object(time, "monotonic", return_value=time.monotonic() + 1801):
            self.assertIsNone(self.narrow(session_id="other"))

    # @lat: [[chat-routing#Provider payloads]]
    def test_skill_rows_and_provider_shapes(self):
        ticket(self.folder, ["read_file"], ["sheets", "demo", "solo"])
        self.start()
        native = {"type": "web_search"}
        responses = {
            "instructions": SYSTEM.replace(" (mandatory)", ""),
            "input": [{"role": "user", "content": SKILLS}],
            "tools": [{"type": "function", "name": n} for n in NAMES] + [native],
            "prompt_cache_key": "user-owned", "extra_headers": {"test": "keep"},
        }
        anthropic = {
            "system": [{"type": "text", "text": SYSTEM, "cache_control": {"type": "ephemeral"}}],
            "tools": [{"name": n, "input_schema": {}} for n in NAMES],
            "tool_choice": {"type": "auto"},
        }
        for original in (REQUEST, responses, anthropic):
            result = self.narrow(original)["request"]
            self.assertEqual(result["tools"], original["tools"][:1] + original["tools"][2:])
            if original is responses:
                text = result["instructions"]
                for key in ("input", "prompt_cache_key", "extra_headers"):
                    self.assertEqual(result[key], original[key])
            elif original is anthropic:
                text = result["system"][0]["text"]
                self.assertEqual(result["system"][0]["cache_control"], {"type": "ephemeral"})
            else:
                text = result["messages"][0]["content"]
            self.assertIn("    - sheets: workbooks", text)
            self.assertIn("  - solo: title", text)
            self.assertIn("[names only]: demo\n", text)
            self.assertNotIn("notes", text)
            self.assertNotIn("pdf", text)

        self.hooks["on_session_end"](**TURN)
        # A capped catalog cannot decide about read_file, sheets, notes or
        # later additions. Any surviving skill still needs its loader.
        ticket(self.folder, candidates={"tools": ["web_search", "skill_view"],
                                       "skills": ["pdf", "demo", "solo"]})
        self.start()
        for original in (REQUEST, responses, anthropic):
            result = self.narrow(original)["request"]
            self.assertEqual(result["tools"], original["tools"][:1] + original["tools"][2:])
            if original is responses:
                text = result["instructions"]
            elif original is anthropic:
                text = result["system"][0]["text"]
            else:
                text = result["messages"][0]["content"]
            self.assertIn("sheets: workbooks", text)
            self.assertIn("[names only]: notes", text)
            self.assertNotIn("pdf", text)
            self.assertNotIn("solo", text)

    def test_only_advertised_candidates_can_be_pruned(self):
        catalog = {"tools": NAMES, "skills": ["pdf", "sheets", "demo", "notes", "solo"]}
        ticket(self.folder, ["read_file"], ["demo"], candidates=catalog)
        self.start()
        updated = SYSTEM.replace("  - solo: title", "  - plugin:more: late discovery")
        original = {**REQUEST, "messages": [{"role": "system", "content": updated}]}
        result = self.narrow(original)["request"]
        self.assertIn("plugin:more: late discovery", result["messages"][0]["content"])
        self.assertIn("[names only]: demo\n", result["messages"][0]["content"])
        self.assertNotIn("notes", result["messages"][0]["content"])
        self.hooks["on_session_end"](**TURN)
        ticket(self.folder, candidates=catalog)
        self.start()
        self.assertNotIn("tools", self.narrow()["request"])

    def test_unknown_or_forced_catalog_fails_open(self):
        for tools, skills in [(["missing"], []), ([], ["pdfx"])]:
            ticket(self.folder, tools, skills)
            self.start()
            self.assertIsNone(self.narrow())
            self.hooks["on_session_end"](**TURN)
        ticket(self.folder, [], ["pdf"])
        self.start()
        for overrides in ({"tool_choice": "required"}, {"tool_choice": {"type": "tool", "name": "read_file"}},
                          {"tools": REQUEST["tools"][:2]}, {"tools": [{}]},
                          {"messages": [{"role": "user", "content": SYSTEM}]},
                          {"messages": [{"role": "system", "content": SYSTEM + SYSTEM}]},
                          {"messages": [{"role": "system", "content": SYSTEM.replace("    - pdf", "unexpected")}]}):
            self.assertIsNone(self.narrow({**REQUEST, **overrides}))

    def test_expired_malformed_or_unsafe_files(self):
        for changes in ({"expiresAt": 0}, {"expiresAt": 10**20}, {"extra": "untrusted"},
                        {"tools": ["bad name"]}, {"tools": ["x"] * 2}, {"skills": "pdf"},
                        {"candidates": None}, {"candidates": {"skills": []}},
                        {"candidates": {"tools": ["bad name"], "skills": []}},
                        {"tools": ["read_file"], "candidates": {"tools": [], "skills": ["read_file"]}},
                        {"skills": ["pdf"], "candidates": {"tools": [], "skills": ["other"]}},
                        {"tools": [str(i) for i in range(129)]},
                        {"skills": [str(i) + "a" * 90 for i in range(48)]}):
            path = ticket(self.folder, **changes)
            self.start()
            self.assertFalse(path.exists())
        for data in ("{", "1" * 17000):
            ticket(self.folder).write_text(data)
            self.start()
        if os.name == "posix":
            ticket(self.folder).chmod(0o644)
            self.start()
        self.ctx.register_middleware.assert_not_called()

    def test_unknown_interpreter_prefix_is_passed_through(self):
        args = ["-I", "-c", "print('test')"]
        with patch.object(os, "execv", side_effect=SystemExit) as execute, patch.dict(os.environ):
            with self.assertRaises(SystemExit):
                BOOTSTRAP["launch"](args)
            execute.assert_called_once_with(sys.executable, [sys.executable, *args])

    def test_respects_other_request_plugins_loaded_after_startup(self):
        self.has_middleware.return_value = True
        ticket(self.folder, ["web_search"])
        self.start()
        self.ctx.register_middleware.assert_not_called()
        self.assertFalse((self.folder / "ready").exists())


@unittest.skipUnless(os.getenv("HERMES_AGENT_TEST_ROOT"), "optional real Agent API compatibility check")
class AgentIntegrationTest(unittest.TestCase):
    def test_real_plugin_interface(self):
        repo = Path(os.environ["HERMES_AGENT_TEST_ROOT"]).resolve()
        with tempfile.TemporaryDirectory() as tmp, patch.dict(
            os.environ, HOME=tmp, HERMES_HOME=tmp, HERMES_DESKTOP="1",
            PATH=os.defpath, TMPDIR=tmp, clear=True,
        ), patch.object(sys, "argv", ["hermes", "serve", "--isolated"]), patch.object(sys, "path", [str(repo), *sys.path]):
            from hermes_cli import main, plugins
            from hermes_cli.middleware import apply_llm_request_middleware

            folder = Path(tmp)
            marker = folder / "ready"
            config = folder / "config.yaml"
            config.write_text("dashboard:\n  turn_isolation: true\n")
            BOOTSTRAP["install"](folder)
            self.assertFalse(marker.exists())
            config.unlink()
            with patch.dict(os.environ, HERMES_ONE_ROUTE_DIR=tmp), patch.object(main, "main", return_value=17):
                self.assertEqual(BOOTSTRAP["launch"](["-m", "hermes_cli.main", "serve", "--isolated"]), 17)
            self.assertEqual(marker.read_text(), "1")
            ticket(folder, ["read_file"])
            plugins.invoke_hook("pre_llm_call", user_message=PROMPT, **TURN)
            result = apply_llm_request_middleware(REQUEST, **TURN)
            self.assertEqual(result.payload["tools"], REQUEST["tools"][:1])
            self.assertEqual(result.original_payload, REQUEST)
            plugins.invoke_hook("on_session_end", **TURN)
            self.assertFalse(apply_llm_request_middleware(REQUEST, **TURN).changed)


if __name__ == "__main__":
    unittest.main()
