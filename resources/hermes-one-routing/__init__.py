"""Process-local Hermes hooks for one-use, per-turn catalog selections."""

import hashlib
import json
import os
from pathlib import Path
import re
import stat
import threading
import time
import uuid


_NAME = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,95}")
_HEADER = re.compile(r"^## Skills(?: \(mandatory\))?\nBefore replying, scan the skills below\.", re.M)
_OPEN = "\n\n<available_skills>\n"
_CLOSE = "\n</available_skills>\n\nOnly proceed without loading a skill if genuinely none are relevant to the task."
_COMPACT_NOTE = ("\n(Categories marked [names only] are outside the current coding "
                 "context, so their descriptions are omitted — the skills work "
                 "normally and load with skill_view(name) as usual.)")


def _private(info, mode):
    return os.name != "posix" or (info.st_uid == os.getuid() and stat.S_IMODE(info.st_mode) == mode)


def _consume(folder, session, message):
    """Claim by rename, so a concurrent rewrite cannot be read or deleted twice."""
    key = hashlib.sha256((session + "\0" + message).encode()).hexdigest()
    claim = folder / (uuid.uuid4().hex + ".claim")
    try:
        (folder / (key + ".json")).rename(claim)
    except FileNotFoundError:
        return None
    try:
        info = claim.lstat()
        if not stat.S_ISREG(info.st_mode) or not _private(info, 0o600) or info.st_size > 16384:
            return None
        data = json.loads(claim.read_text(encoding="utf8"))
    finally:
        claim.unlink(missing_ok=True)
    if not isinstance(data, dict) or set(data) - {"candidates"} != {"tools", "skills", "expiresAt"}:
        return None
    now = time.time() * 1000
    if type(data["expiresAt"]) is not int or not now < data["expiresAt"] <= now + 120000:
        return None
    selected = _names(data)
    if "candidates" not in data:
        return (*selected, None)
    catalog = data["candidates"]
    if not isinstance(catalog, dict) or set(catalog) != {"tools", "skills"}:
        return None
    candidates = _names(catalog)
    if not all(group <= available for group, available in zip(selected, candidates)):
        return None
    return (*selected, candidates)


def _names(data):
    tools, skills = data["tools"], data["skills"]
    if not isinstance(tools, list) or not isinstance(skills, list):
        raise ValueError
    names = tools + skills
    if (len(names) > 128 or any(not isinstance(n, str) or not _NAME.fullmatch(n) for n in names)
            or sum(map(len, names)) > 4096 or len(set(tools)) + len(set(skills)) != len(names)):
        raise ValueError
    return frozenset(tools), frozenset(skills)


def _index_rows(rows, wanted, candidates):
    """Accept the full and names-only index formats rendered by prompt_builder."""
    def keep(name):
        return name in wanted or (candidates is not None and name not in candidates)

    filtered, found = [], set()
    header = None
    for line in rows.split("\n"):
        if line.startswith(("    - ", "  - ")):
            name = line.lstrip()[2:].split(": ", 1)[0]
            if not name or (line.startswith("    ") and header is None):
                raise ValueError
            if line.startswith("  - "):
                header = None
            if keep(name):
                if header:
                    filtered.append(header)
                    header = ""
                filtered.append(line)
                found.add(name)
        elif line.startswith("  ") and " [names only]: " in line:
            category, names = line.split(" [names only]: ", 1)
            selected = [name for name in names.split(", ") if keep(name)]
            if selected:
                filtered.append(category + " [names only]: " + ", ".join(selected))
                found.update(selected)
            header = None
        elif re.fullmatch(r"  \S[^:]*:(?: .*)?", line):
            header = line
        else:
            raise ValueError
    if not wanted <= found:
        raise ValueError
    return "\n".join(filtered)


def _system_catalog(request, skills, candidates):
    """Only touch the generated Skills section in a provider system field."""
    seen = False
    remaining = False

    def replace(text):
        nonlocal seen, remaining
        if not isinstance(text, str) or "<available_skills>" not in text:
            return text
        header = _HEADER.search(text)
        if seen or not header or text.count("<available_skills>") != 1:
            raise ValueError
        seen = True
        start = text.index(_OPEN, header.end())
        preface = text[header.end():start]
        if "skill_view(name)" not in preface or "\n\n" in preface or "\n#" in preface:
            raise ValueError
        index = start + len(_OPEN)
        end = text.index(_CLOSE, index)
        rows = _index_rows(text[index:end], skills, candidates)
        if rows:
            remaining = True
            return text[:index] + rows + text[end:]
        tail = text[end + len(_CLOSE):]
        return text[:header.start()] + tail.removeprefix(_COMPACT_NOTE)

    def content(value):
        if isinstance(value, list):
            return [{**node, "text": replace(node["text"])}
                    if isinstance(node, dict) and node.get("type") == "text" and "text" in node
                    else node for node in value]
        return replace(value)

    for field in ("instructions", "system"):
        if field in request:
            request[field] = content(request[field])
    if isinstance(request.get("messages"), list):
        request["messages"] = [
            {**m, "content": content(m["content"])}
            if isinstance(m, dict) and m.get("role") == "system" and "content" in m else m
            for m in request["messages"]
        ]
    if skills and not seen:
        raise ValueError
    return remaining


def _tool_name(tool):
    if tool.get("type") == "function":
        name = tool.get("function", tool).get("name")
    elif "input_schema" in tool and "type" not in tool:
        name = tool.get("name")
    elif isinstance(tool.get("type"), str):
        return None  # Native provider features are outside the Agent catalog.
    else:
        raise ValueError
    if not isinstance(name, str) or not name:
        raise ValueError
    return name


def _narrow(original, tools, skills, candidates):
    offered = original.get("tools")
    if not isinstance(offered, list) or not offered:
        return None
    choice = original.get("tool_choice")
    if isinstance(choice, dict):
        choice = choice.get("type", "")
    if choice not in (None, "auto", "none"):
        return None  # A required or forced tool takes precedence.
    names = [_tool_name(tool) for tool in offered]
    request = dict(original)
    remaining = _system_catalog(request, skills, candidates[1] if candidates else None)
    allowed = tools | {"skill_view"} if remaining else tools
    if not allowed.issubset(names):
        return None
    # The sampled inventory may omit names because of caps, formatting or
    # late discovery. The backend has no say over anything it never saw.
    kept = [tool for name, tool in zip(names, offered)
            if name is None or name in allowed or (candidates and name not in candidates[0])]
    if kept:
        request["tools"] = kept
    else:
        for key in ("tools", "tool_choice", "parallel_tool_calls"):
            request.pop(key, None)
    return {"request": request} if request != original else None


class _Turns:
    def __init__(self, ctx, folder, has_middleware):
        self.ctx, self.folder = ctx, folder
        self.has_middleware = has_middleware
        self.lock = threading.Lock()
        self.active = {}
        self.registered = False

    def start(self, session_id="", turn_id="", platform="", user_message=None, parent_session_id=None, **_):
        if (platform != "desktop" or parent_session_id or not session_id or not turn_id
                or not isinstance(user_message, str) or not user_message):
            return
        try:
            route = _consume(self.folder, session_id, user_message)
            if route is None:
                return
            with self.lock:
                # Hermes deep-copies requests when middleware is present. Keep
                # that cost off the normal path until the first routed turn.
                if not self.registered:
                    # Older Hermes invokes all rewriters on the same original
                    # request. Never replace an existing plugin's changes.
                    if self.has_middleware and self.has_middleware("llm_request"):
                        (self.folder / "ready").unlink(missing_ok=True)
                        return
                    self.ctx.register_middleware("llm_request", self.filter)
                    self.registered = True
                now = time.monotonic()
                self.active = {k: v for k, v in self.active.items() if v[0] > now}
                if len(self.active) < 256:
                    self.active[session_id, turn_id] = (now + 1800, route)
        except Exception:
            return

    def filter(self, request, session_id="", turn_id="", platform="", **_):
        if platform != "desktop":
            return None
        try:
            with self.lock:
                active = self.active.get((session_id, turn_id))
            if active and active[0] > time.monotonic():
                return _narrow(request, *active[1])
        except Exception:
            # Unknown provider shape, skill block or stale catalog. Keep the
            # original provider request intact and never log its contents.
            return None

    def finish(self, session_id="", turn_id="", **_):
        with self.lock:
            self.active.pop((session_id, turn_id), None)


def register(ctx, *, directory=None, has_middleware=None):
    """No global installation or persisted profile configuration is needed."""
    directory = directory or os.environ.pop("HERMES_ONE_ROUTE_DIR", None)
    if not directory or os.getenv("HERMES_DESKTOP") != "1" or not callable(getattr(ctx, "register_middleware", None)):
        return
    folder = Path(directory)
    info = folder.lstat()
    if not folder.is_absolute() or not stat.S_ISDIR(info.st_mode) or not _private(info, 0o700):
        return
    if has_middleware and has_middleware("llm_request"):
        return
    turns = _Turns(ctx, folder, has_middleware)
    ctx.register_hook("on_session_end", turns.finish)
    ctx.register_hook("pre_llm_call", turns.start)
    with (folder / "ready").open("x", encoding="ascii") as marker:
        marker.write("1")
