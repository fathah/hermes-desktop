"""Run an app-owned Hermes dashboard with a process-local plugin."""

import os
from pathlib import Path
import runpy
import sys


def install(directory):
    """An older Agent or a separate turn worker must keep the direct path."""
    try:
        from hermes_cli.config import read_raw_config
        from hermes_cli.managed_scope import apply_managed_overlay
        from hermes_cli.middleware import apply_llm_request_middleware
        from hermes_cli.plugins import (
            PluginContext, PluginManifest, VALID_HOOKS, VALID_MIDDLEWARE, get_plugin_manager,
        )
        from utils import env_var_enabled, is_truthy_value

        if (not callable(apply_llm_request_middleware)
                or not {"pre_llm_call", "on_session_end"} <= VALID_HOOKS
                or "llm_request" not in VALID_MIDDLEWARE
                or env_var_enabled("HERMES_SAFE_MODE")
                or env_var_enabled("HERMES_DESKTOP_TERMINAL")):
            return
        config = apply_managed_overlay(read_raw_config())
        if is_truthy_value(config.get("dashboard", {}).get("turn_isolation")):
            return
        manager = get_plugin_manager()
        ctx = PluginContext(PluginManifest(name="hermes-one-routing"), manager)
        plugin = runpy.run_path(str(Path(__file__).with_name("__init__.py")))
        plugin["register"](ctx, directory=directory, has_middleware=manager.has_middleware)
    except Exception:
        # Never block chat startup or log potentially sensitive config values.
        return


def launch(args):
    directory = os.environ.pop("HERMES_ONE_ROUTE_DIR", None)
    if args[:2] == ["-m", "hermes_cli.main"]:
        # Legacy Windows uses python -m with cwd set to the Agent checkout.
        # Managed Python already inserts the selected repo in isolated mode.
        if not sys.flags.isolated:
            sys.path.insert(0, os.getcwd())
        sys.argv = args[1:]
    elif args and Path(args[0]).name == "hermes":
        sys.argv = args
        sys.path.insert(0, str(Path(args[0]).resolve().parent))
    else:
        # An unfamiliar interpreter prefix belongs to the original launcher.
        os.execv(sys.executable, [sys.executable, *args])

    # The CLI selects HERMES_HOME from --profile at import time. Both the
    # legacy hermes script and the managed -m entry point call this same main.
    from hermes_cli.main import main

    if directory and os.getenv("HERMES_DESKTOP") == "1":
        install(directory)
    return main()


if __name__ == "__main__":
    raise SystemExit(launch(sys.argv[1:]))
