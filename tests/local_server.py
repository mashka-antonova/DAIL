import json
import socket
import time
from contextlib import contextmanager
from http.client import HTTPConnection
from threading import Thread
from urllib.parse import quote

import uvicorn

from server.app import create_app
from server.projects.import_csv import DEFAULT_LIMITS


@contextmanager
def local_server(data, limits=DEFAULT_LIMITS):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        api = create_app(data, port, limits)
        server = uvicorn.Server(uvicorn.Config(api, access_log=False, log_level="error", ws="none"))
        worker = Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        worker.start()
        try:
            for _ in range(250):
                if server.started:
                    break
                time.sleep(0.02)
            else:
                raise RuntimeError("Server startup timeout")
            yield Client(port)
        finally:
            server.should_exit = True
            worker.join(timeout=10)


class Client:
    def __init__(self, port):
        self.port = port

    def request(self, method, route, body=None, *, status=200, headers=None, raw=False):
        fields = {"Origin": f"http://127.0.0.1:{self.port}", "X-DAIL-Client": "1"}
        if isinstance(body, dict):
            fields["Content-Type"] = "application/json"
            body = json.dumps(body).encode()
        fields.update(headers or {})
        connection = HTTPConnection("127.0.0.1", self.port, timeout=120)
        try:
            connection.request(method, "/api/v1" + route, body, fields)
            response = connection.getresponse()
            result = response.read()
            if response.status != status:
                raise AssertionError((route, status, response.status, result[:300]))
            return result if raw else json.loads(result)
        finally:
            connection.close()

    def upload(self, data, scope="", query="", filename="Проба 1.csv", status=200, length=None):
        headers = {"X-DAIL-Filename": quote(filename), "Content-Type": "application/octet-stream"}
        if length is not None:
            headers["Content-Length"] = str(length)
        return self.request(
            "POST", scope + "/imports" + query, data, headers=headers, status=status
        )

    def confirm(self, preview, scope="", status=200, **values):
        return self.request(
            "POST", scope + "/imports/" + preview["id"] + "/confirm", values, status=status
        )
