"""Full-size preparation, comparison and rollback in an isolated test catalog."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

from server.projects.import_csv import Limits
from tests.bench_csv import peak_mib
from tests.local_server import local_server


def main():
    limits = Limits()
    with TemporaryDirectory(prefix="dail-versions-") as name:
        root = Path(name)
        csv = root / "source.csv"
        header = b"record,code,channel,note\n"
        width, extra = divmod(limits.byte_count - len(header), limits.records)
        with csv.open("wb") as file:
            file.write(header)
            for i in range(limits.records):
                text = " online " if i % 2 else "online"
                prefix = f"{i + 1:07d},0042,{text}, ".encode()
                file.write(prefix + b"x" * (width + (i < extra) - len(prefix) - 2) + b" \n")
        size = csv.stat().st_size
        assert size == limits.byte_count
        with local_server(root / "data") as client:
            with csv.open("rb") as stream:
                refs = client.confirm(client.upload(stream, length=size), name="Bench")
            d = "/projects/{projectId}/datasets/{datasetId}/versions".format(**refs)
            actions = [{"kind": "trim_text", "columnId": f"c{i}"} for i in (2, 3)]
            actions.append({"kind": "rename_column", "columnId": "c2", "newName": "Канал"})
            start = perf_counter()
            p = client.request("POST", d + "/1/previews", {"actions": actions})
            delay = perf_counter() - start
            assert p["changedCells"] == 1500000 and p["changedRows"] == 1000000
            assert p["changedHeaders"] == 1 and p["mergedGroups"] == 1
            start = perf_counter()
            child = client.request(
                "POST", d + "/1/previews/" + p["id"] + "/apply", {"key": "bench"}
            )
            save = perf_counter() - start
            assert child["versionId"] == 2
        with local_server(root / "data") as c:
            start = perf_counter()
            last = c.request("GET", d + "/1/compare/2?offset=1499950")
            compare = perf_counter() - start
            assert len(last["changes"]) == 50 and last["total"] == 1500000
            assert last["changes"][-2] == {
                "record": 1000000,
                "columnId": "c2",
                "before": " online ",
                "after": "online",
            }
            assert (
                c.request("GET", d + "/2/distributions?column_id=c2")["categories"][0]["count"]
                == 1000000
            )
            c.request("POST", d + "/1/activate", {})
            assert c.request("GET", d + "/1/rows?offset=999999")["rows"][0][2] == " online "
            print(
                json.dumps(
                    {
                        "bytes": size,
                        "changedCells": last["total"],
                        "changedRows": last["changedRows"],
                        "previewSeconds": round(delay, 2),
                        "applySeconds": round(save, 2),
                        "compareSeconds": round(compare, 2),
                        "peakMiB": peak_mib(),
                    }
                )
            )


if __name__ == "__main__":
    main()
