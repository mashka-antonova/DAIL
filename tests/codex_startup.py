"""Opt-in Windows CLI compatibility check. No real profile, account RPC or model turn."""

import os
import subprocess
import tempfile
import threading
from pathlib import Path

from server.assistant.control import Control
from server.codex import transport as cli


class StartupPipe(cli.Pipe):
    def send(self, message):
        if message.get("method") not in {
            "initialize",
            "initialized",
            "config/read",
            "modelProvider/list",
            "thread/start",
        }:
            raise RuntimeError("Only local session setup is allowed")
        super().send(message)


def verify(exe, settings):
    with tempfile.TemporaryDirectory(prefix="dail-startup-") as name:
        root = Path(name)
        work = root / "blank"
        work.mkdir()
        (root / "AGENTS.md").write_text("Synthetic guide", encoding="utf-8")
        config = root / "config.toml"
        config.write_text(settings, encoding="utf-8")
        env = {
            k: v
            for k, v in os.environ.items()
            if k.upper() in {"SYSTEMROOT", "WINDIR", "PROGRAMDATA"}
        }
        for var in ("CODEX_HOME", "USERPROFILE", "HOME", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA"):
            env[var] = name
        process = subprocess.Popen(
            cli.server_args(exe, name, config),
            cwd=work,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            creationflags=cli.HIDDEN,
            shell=False,
        )
        timer = threading.Timer(15, process.kill)
        timer.start()
        pipe = StartupPipe(process)
        try:
            control = Control(None, None, None, None)
            session = cli.Session(pipe, work, control)
            session.initialize()
            session.open_thread()
            assert control.info["isolated"] and not control.sent and not session.running
        finally:
            pipe.close()
            timer.cancel()
        assert config.read_text(encoding="utf-8") == settings


if __name__ == "__main__":
    exe, version = cli.check_cli()
    verify(exe, "")
    verify(
        exe,
        'notify=["synthetic-notifier"]\n[mcp_servers.synthetic]\ncommand="synthetic-unavailable"\nrequired=true\n',
    )
    print(version, "isolated startup passed twice, no model turns")
