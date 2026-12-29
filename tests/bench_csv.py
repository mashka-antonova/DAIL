"""Round-trip a synthetic file at both configured limits. No personal data."""

import hashlib
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

from server.projects.import_csv import Limits
from tests.local_server import local_server


def peak_mib():
    if os.name == "nt":
        import ctypes as c
        from ctypes.wintypes import DWORD, HANDLE

        class Memory(c.Structure):
            _fields_ = [
                ("size", DWORD),
                ("faults", DWORD),
                ("peak", c.c_size_t),
                ("rest", c.c_size_t * 7),
            ]

        info = Memory()
        kernel = c.windll.kernel32
        kernel.GetCurrentProcess.restype = HANDLE
        ok = c.windll.psapi.GetProcessMemoryInfo(
            HANDLE(kernel.GetCurrentProcess()), c.byref(info), c.sizeof(info)
        )
        return round(info.peak / 1024**2, 1) if ok else None
    return None


def main():
    limits = Limits()
    header = b"record,coupon_upc,channel,comment\n"
    width, tail = divmod(limits.byte_count - len(header), limits.records)
    with TemporaryDirectory(prefix="DAIL bench ") as name:
        root = Path(name)
        csv = root / "test.csv"
        with csv.open("wb") as stream:
            stream.write(header)
            for i in range(1, limits.records + 1):
                prefix = f"{i:07d},0042,online,".encode()
                stream.write(prefix + b"x" * (width - len(prefix) - 1 + int(i <= tail)) + b"\n")
        size = csv.stat().st_size
        assert size == limits.byte_count
        with csv.open("rb") as stream:
            sha = hashlib.file_digest(stream, "sha256").hexdigest()
        with local_server(root / "data") as client:
            start = perf_counter()
            with csv.open("rb") as stream:
                preview = client.upload(stream, length=size)
            assert preview["rows"] == limits.records and preview["sha256"] == sha
            refs = client.confirm(preview, name="Bench")
            duration = perf_counter() - start
        csv.unlink()
        with local_server(root / "data") as reopened:
            base = "/projects/{projectId}/datasets/{datasetId}".format(**refs)
            start = perf_counter()
            page = reopened.request("GET", base + "/versions/1/rows?offset=999950")
            delay = perf_counter() - start
            assert len(page["rows"]) == 50 and page["rows"][-1][:2] == ["1000000", "0042"]
        print(
            json.dumps(
                {
                    "bytes": size,
                    "rows": preview["rows"],
                    "seconds": round(duration, 3),
                    "last_page_ms": round(delay * 1000, 1),
                    "process_peak_MiB": peak_mib(),
                }
            )
        )


if __name__ == "__main__":
    main()
