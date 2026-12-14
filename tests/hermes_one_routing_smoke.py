"""Opt-in loopback smoke for a real Hermes checkout and a synthetic model.

Run AGENT/venv/bin/python -I -B tests/hermes_one_routing_smoke.py AGENT.
The Agent venv provides websockets. Run outside the normal unit suite.
"""

import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import threading
import time

from websockets.sync.client import connect


HOST = "127.0.0.1"
PLUGIN = Path(__file__).resolve().parents[1] / "resources" / "hermes-one-routing" / "bootstrap.py"
PROMPTS = ["Check baseline", "Greetings 👋! " + "synthetic text " * 120 + " END",
           "Look up water", "Check a capped catalog", "Check restoration"]
# Keep the dashboard's model and all its Python network activity on loopback.
LAUNCH = """
import runpy, sys
def local_only(event, args):
    if event in ('socket.getaddrinfo', 'socket.connect', 'socket.sendto'):
        address = args[0] if event == 'socket.getaddrinfo' else args[-1]
        if isinstance(address, tuple):
            address = address[0]
        if address not in ('127.0.0.1', 'localhost', '::1', None):
            raise PermissionError('Local mocks only')
sys.addaudithook(local_only)
sys.argv = sys.argv[1:]
runpy.run_path(sys.argv[0], run_name='__main__')
"""


class Model(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, kind, body):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body.encode())))
        self.end_headers()
        self.wfile.write(body.encode())

    def do_GET(self):
        self.respond("application/json", '{"data":[{"id":"mock"}]}')

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        # Ignore auxiliary requests such as automatic title generation.
        last = data["messages"][-1]
        if last.get("role") == "user" and last.get("content") in PROMPTS:
            self.server.captures.setdefault(last["content"], data)
        meta = {"id": "mock-id", "model": "mock", "created": int(time.time())}
        text = {"role": "assistant", "content": "Looks good!"}
        if data.get("stream"):
            chunks = [{"index": 0, "delta": text, "finish_reason": None},
                      {"index": 0, "delta": {}, "finish_reason": "stop"}]
            body = "".join("data: " + json.dumps({**meta, "object": "chat.completion.chunk",
                                                  "choices": [c]}) + "\n\n" for c in chunks)
            self.respond("text/event-stream", body + "data: [DONE]\n\n")
        else:
            self.respond("application/json", json.dumps({
                **meta, "object": "chat.completion",
                "choices": [{"index": 0, "message": text, "finish_reason": "stop"}],
            }))


def receive(ws, request_id=None, event=None):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        frame = json.loads(ws.recv(timeout=max(.01, deadline - time.monotonic())))
        params = frame.get("params", {})
        if frame.get("error") or params.get("type") == "error":
            raise RuntimeError("Agent rejected synthetic request")
        if request_id and frame.get("id") == request_id:
            return frame["result"]
        if event and params.get("type") == event:
            return params["payload"]
    raise TimeoutError(request_id or event)


def rpc(ws, method, **params):
    ws.send(json.dumps({"jsonrpc": "2.0", "id": method, "method": method, "params": params}))
    return receive(ws, request_id=method)


def catalog(info, key):
    return {name for names in info.get(key, {}).values() for name in names}


# @lat: [[chat-routing#Real Agent smoke]]
def exercise(ws, routes, captures):
    assert (routes / "ready").read_text() == "1"
    session = rpc(ws, "session.create", cols=96, cwd=str(routes.parent))
    start = time.monotonic()
    info = session.get("info", {})
    print("Immediate catalog", len(catalog(info, "tools")), "tools,", len(catalog(info, "skills")), "skills")
    if not info.get("tools") or not info.get("skills"):
        info = receive(ws, event="session.info")
    print("Populated catalog after", round((time.monotonic() - start) * 1000), "ms,",
          len(catalog(info, "tools")), "tools,", len(catalog(info, "skills")), "skills")
    assert {"read_file", "skill_view"} <= catalog(info, "tools")
    assert {"water", "forest"} <= catalog(info, "skills")
    candidates = {kind: sorted(catalog(info, kind)) for kind in ("tools", "skills")}
    baseline = []
    for idx, prompt in enumerate(PROMPTS):
        if idx in (1, 2, 3):
            key = hashlib.sha256((session["stored_session_id"] + "\0" + prompt).encode()).hexdigest()
            path = routes / (key + ".json")
            path.touch(mode=0o600, exist_ok=False)
            ticket = {"tools": ["read_file"] if idx == 2 else [],
                      "skills": ["water"] if idx == 2 else [],
                      "candidates": candidates,
                      "expiresAt": int(time.time() * 1000) + 30000}
            if idx == 3:
                ticket["candidates"] = {"tools": ["read_file", "skill_view"], "skills": ["forest"]}
            path.write_text(json.dumps(ticket))
        rpc(ws, "prompt.submit", session_id=session["session_id"], text=prompt)
        receive(ws, event="message.complete")
        request = captures[prompt]  # The complete, untruncated user message reached the model.
        tools = request.get("tools", [])
        size = len(json.dumps(tools, ensure_ascii=False, separators=(",", ":")).encode()) if tools else 0
        print("Turn", idx + 1, "sent", len(tools), "tools in", size, "UTF-8 schema bytes")
        system = str([m for m in request["messages"] if m["role"] == "system"])
        if idx in (1, 2, 3):
            assert not path.exists()
        if idx == 0:
            assert len(tools) > 2 and "Local mock forest demo" in system
            baseline = tools
        elif idx == 1:
            assert "tools" not in request and "<available_skills>" not in system
        elif idx == 2:
            assert {t["function"]["name"] for t in tools} == {"read_file", "skill_view"}
            assert "Local mock water demo" in system and "Local mock forest demo" not in system
        elif idx == 3:
            assert tools == [t for t in baseline if t["function"]["name"] != "read_file"]
            assert "Local mock water demo" in system and "Local mock forest demo" not in system
        else:
            assert tools == baseline and "Local mock forest demo" in system


def run(repo, base, model):
    home, routes = base / ".hermes", base / "routes"
    routes.mkdir(mode=0o700)
    for skill in ("water", "forest"):
        folder = home / "skills" / "example" / skill
        folder.mkdir(parents=True)
        (folder / "SKILL.md").write_text(
            f"---\nname: {skill}\ndescription: Local mock {skill} demo\n---\nUse the sample.\n")
    (home / "config.yaml").write_text(
        f"model:\n  default: mock\n  provider: custom\n  base_url: http://{HOST}:{model.server_port}/v1\n"
        "  api_key: local-test\n  context_length: 128000\nagent:\n  max_turns: 1\n")
    token = secrets.token_hex(16)
    env = dict(HOME=str(base), USERPROFILE=str(base), TMPDIR=str(base), HERMES_HOME=str(home),
               HERMES_DESKTOP="1", HERMES_DASHBOARD_SESSION_TOKEN=token, HERMES_ONE_ROUTE_DIR=str(routes),
               PATH=os.defpath, HTTP_PROXY="http://127.0.0.1:9", HTTPS_PROXY="http://127.0.0.1:9",
               NO_PROXY="127.0.0.1,localhost", GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
    with socket.socket() as s:
        s.bind((HOST, 0))
        port = s.getsockname()[1]
    proc = subprocess.Popen(
        [sys.executable, "-I", "-B", "-c", LAUNCH, str(PLUGIN), str(repo / "hermes"),
         "serve", "--isolated", "--no-open", "--host", HOST, "--port", str(port)],
        cwd=base, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(250):
            if proc.poll() is not None:
                raise RuntimeError("Hermes exited before startup")
            try:
                ws = connect(f"ws://{HOST}:{port}/api/ws?token={token}", open_timeout=3, close_timeout=1)
                break
            except ConnectionRefusedError:
                time.sleep(.08)
        else:
            raise TimeoutError("Hermes startup")
        with ws:
            exercise(ws, routes, model.captures)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


if __name__ == "__main__":
    if not __debug__ or len(sys.argv) != 2 or not (Path(sys.argv[1]) / "hermes").is_file():
        raise SystemExit(__doc__)
    with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer((HOST, 0), Model) as server:
        server.captures = {}
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            run(Path(sys.argv[1]).resolve(), Path(tmp), server)
        finally:
            server.shutdown()
