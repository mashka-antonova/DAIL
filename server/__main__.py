"""Run with python -m server. Production and tests use the same local-only routes."""

import argparse
import json
import os
import socket
import threading
import time
from pathlib import Path
from urllib.request import ProxyHandler, build_opener

import uvicorn

from server.app import INDEX, create_app


def main():
    parser = argparse.ArgumentParser(description="DAIL")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--open", action=argparse.BooleanOptionalAction, default=False)
    parser.add_argument("--data-dir", type=Path)
    args = parser.parse_args()
    local = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".local" / "share"))
    root = args.data_dir or local / "DAIL" / "data"
    address = ("127.0.0.1", args.port)
    url = f"http://127.0.0.1:{args.port}/"
    if not INDEX.is_file():
        raise SystemExit("DAIL: run pnpm run build first.")
    with socket.socket() as listener:
        try:
            listener.bind(address)
        except OSError:
            if args.open:
                try:
                    with build_opener(ProxyHandler({})).open(url + "api/v1/health", timeout=1) as r:
                        if json.load(r).get("app") == "DAIL":
                            open_browser(url)
                            return
                except (ValueError, OSError):
                    pass
            raise SystemExit("DAIL: port is busy. Check existing DAIL windows.") from None
        app = create_app(root, args.port)
        server = uvicorn.Server(
            uvicorn.Config(
                app,
                host=address[0],
                port=args.port,
                proxy_headers=False,
                access_log=False,
                log_level="warning",
                ws="none",
            )
        )

        def announce():
            while not server.started and not server.should_exit:
                time.sleep(0.05)
            if server.started:
                print(f"DAIL   {url}    Ctrl+C to stop", flush=True)
                if args.open:
                    open_browser(url)

        threading.Thread(target=announce, daemon=True).start()
        server.run(sockets=[listener])


def open_browser(url):
    try:
        if os.name == "nt":
            os.startfile(url)
        else:
            import webbrowser

            webbrowser.open(url)
    except OSError:
        print(f"DAIL: open {url} in a browser.", flush=True)


if __name__ == "__main__":
    main()
