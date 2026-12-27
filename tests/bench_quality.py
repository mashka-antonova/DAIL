"""Synthetic CSV at both limits. No loaded user projects touched."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter, sleep

from tests.bench_csv import peak_mib
from tests.local_server import local_server


def main():
    with TemporaryDirectory(prefix="dail-quality-") as name:
        root = Path(name)
        file = root / "million.csv"
        header = b"record_id,amount,region,comment\n"
        width, extra = divmod(100 * 1024**2 - len(header), 1_000_000)
        with file.open("wb") as stream:
            stream.write(header)
            first = None
            for i in range(1_000_000):
                length = width + (i < extra)
                prefix = f"{i:07d},{i % 1000},{'A' if i % 10 else ''},".encode()
                if i == 0:
                    first = prefix + b"x" * (width - 1 - len(prefix)) + b"\n"
                line = prefix + b"x" * (length - 1 - len(prefix)) + b"\n"
                if i == 999_999:
                    line = first
                if i == 0:
                    line = first
                if i == 1:
                    line = line[:-1] + b"x\n"
                stream.write(line)
        size = file.stat().st_size
        assert size == 100 * 1024**2
        with local_server(root / "data") as client:
            with file.open("rb") as stream:
                refs = client.confirm(client.upload(stream, length=size), name="Benchmark")
            url = "/projects/{projectId}/datasets/{datasetId}/versions/1/audits".format(**refs)
            start = perf_counter()
            task = client.request("POST", url, {"settings": {}}, status=202)
            path = url + "/" + task["id"]
            while perf_counter() - start < 300:
                summary = client.request("GET", url)["runs"][0]
                if summary["state"] not in ("running", "queued"):
                    break
                sleep(0.25)
            elapsed = perf_counter() - start
            assert summary["state"] == "done", summary
        file.unlink()
        with local_server(root / "data") as client:
            result = client.request("GET", path)
            assert result["missing"]["total"] == 100001
            assert result["matches"][0]["repeats"] == 1
            details = client.request(
                "POST", path + "/rows", {"filter": {"mode": "exact", "group": 1}}
            )
            assert [r["id"] for r in details["rows"]] == [1, 1000000]
            print(
                json.dumps(
                    {
                        "bytes": size,
                        "elapsedSeconds": round(elapsed, 2),
                        "peakMiB": peak_mib(),
                        "missing": result["missing"]["total"],
                        "group": [1, 1000000],
                    }
                )
            )


if __name__ == "__main__":
    main()
