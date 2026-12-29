import hashlib
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from server.projects.import_csv import Limits
from tests.local_server import local_server

SAMPLE = (Path(__file__).parents[1] / "src/data/coupons_demo.csv").read_bytes()


class ImportTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(prefix="DAIL проверка ")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.client = self.enterContext(local_server(self.root))

    def test_preview_commit_restart_and_download(self):
        c = self.client
        preview = c.upload(SAMPLE)
        self.assertEqual(preview["rows"], 8)
        self.assertEqual(len(preview["columns"]), 5)
        self.assertEqual(preview["sample"][1][2], "0042")
        self.assertEqual(preview["sample"][3][-1], "")
        self.assertEqual(preview["sample"][4][-1], " Касса ")
        self.assertEqual(c.request("GET", "/projects"), [])
        self.assertEqual(preview["sha256"], hashlib.sha256(SAMPLE).hexdigest())
        refs = c.confirm(preview, name="Магазин", description="Проверка V1")
        self.assertEqual(refs, c.confirm(preview, name="Магазин"))
        scope = "/projects/" + refs["projectId"]
        dataset = scope + "/datasets/" + refs["datasetId"]
        self.assertEqual(c.request("GET", scope + "/events")["total"], 2)
        with local_server(self.root) as reopened:
            self.assertEqual(reopened.request("GET", "/projects")[0]["tableCount"], 1)
            self.assertEqual(reopened.request("GET", scope)["description"], "Проверка V1")
            self.assertEqual(reopened.request("GET", dataset + "/original", raw=True), SAMPLE)
            page = reopened.request("GET", dataset + "/versions/1/rows")
            self.assertEqual(page["version"], "V1")
            self.assertEqual(page["schema"][2]["columnId"], "c2")
            self.assertEqual(page["rows"], preview["sample"])

    def test_projects_are_isolated_and_files_are_independent(self):
        c = self.client

        def make(name):
            return (
                "/projects/"
                + c.request("POST", "/projects", {"name": name}, status=201)["projectId"]
            )

        first, other = make("Первый"), make("Второй")
        self.assertEqual(c.request("GET", first)["datasets"], [])
        a = c.upload(SAMPLE, first)
        c.confirm(a, other, status=404)
        key = c.confirm(a, first)["datasetId"]
        c.request("GET", other + "/datasets/" + key + "/versions/1/rows", status=404)
        c.request("GET", other + "/datasets/" + key + "/original", status=404)
        b = c.upload(b"a;b\n1;2", first)
        c.confirm(b, first)
        tables = c.request("GET", first)["datasets"]
        self.assertEqual([x["rows"] for x in tables], [1, 8])
        self.assertEqual(c.request("GET", first + "/events")["total"], 3)
        c.request("GET", other + "/events?dataset_id=" + key, status=404)
        self.assertEqual(c.request("GET", other)["datasets"], [])
        c.upload(b"a,b\none", first, status=422)
        self.assertEqual(c.request("GET", first)["datasets"], tables)

    def test_text_formats_and_multiline_records(self):
        c = self.client
        text = 'Код;Текст;Пусто\r\n001;"он ""да"";\r\nещё";\r\n0;NA;NULL'
        for codec, query in [("utf-8-sig", ""), ("cp1251", "?encoding=windows-1251&delimiter=%3B")]:
            p = c.upload(text.encode(codec), query=query)
            self.assertEqual(p["delimiter"], ";")
            self.assertEqual(p["sample"], [["001", 'он "да";\r\nещё', ""], ["0", "NA", "NULL"]])
        tab = c.upload(b"id\ttext\n07\t=1+2")
        self.assertEqual(tab["sample"], [["07", "=1+2"]])
        self.assertEqual(tab["delimiter"], "\t")

    def test_single_column_header_only_and_cancel(self):
        c = self.client
        p = c.upload(b"single\n")
        self.assertTrue(p["singleColumn"])
        self.assertEqual(p["rows"], 0)
        self.assertEqual(c.confirm(p, name="One", status=422)["code"], "one_column")
        c.confirm(p, name="One", oneColumn=True)
        q = c.upload(b"code\n42")
        c.request("DELETE", "/imports/" + q["id"])
        c.confirm(q, name="Cancelled", oneColumn=True, status=409)
        self.assertFalse(any((self.root / "staging").iterdir()))
        self.assertEqual(len(c.request("GET", "/projects")), 1)

    def test_event_history_pages_and_filters(self):
        c = self.client
        refs = c.confirm(c.upload(SAMPLE), name="History")
        scope = "/projects/" + refs["projectId"]
        for i in range(3):
            c.confirm(c.upload(b"x,y\na,b", scope, filename=f"test{i}.csv"), scope)
        events = scope + "/events"
        result = c.request("GET", events + "?actor=user&offset=2&limit=2")
        self.assertEqual(result["total"], 5)
        self.assertEqual(len(result["items"]), 2)
        self.assertEqual(result["items"][1]["datasetId"], refs["datasetId"])
        self.assertEqual(c.request("GET", events + "?actor=agent")["total"], 0)
        history = c.request("GET", events + "?dataset_id=" + refs["datasetId"])
        self.assertEqual(history["items"], [result["items"][1]])

    def test_interrupted_save_rolls_back_and_can_retry(self):
        c = self.client
        preview = c.upload(SAMPLE)
        with patch.object(Path, "rename", side_effect=PermissionError("busy")):
            response = c.confirm(preview, name="Retry", status=503)
        self.assertEqual(response["code"], "storage")
        self.assertEqual(c.request("GET", "/projects"), [])
        self.assertFalse(any((self.root / "tables").iterdir()))
        refs = c.confirm(preview, name="Retry")
        scope = "/projects/" + refs["projectId"]
        self.assertEqual(c.request("GET", scope + "/events")["total"], 2)
        self.assertEqual(len(c.request("GET", scope)["datasets"]), 1)
        self.assertFalse(any((self.root / "staging").iterdir()))

    def test_invalid_inputs_never_publish_partial_tables(self):
        c = self.client
        for data, code in [
            (b"", "empty"),
            (b"a,,b\n1,2,3", "empty_header"),
            (b"a,a\n1,2", "duplicate_header"),
            (b'a,b\nA,"a\n', "quotes"),
            (b"a,b\n1,2\n3", "width"),
            ("код;сумма\n1;2".encode("cp1251"), "encoding"),
            (b"a,b\n0,\x00", "binary"),
        ]:
            self.assertEqual(c.upload(data, status=422)["code"], code)
        late = c.upload(b"a,b\n" + b"1,2\n" * 500 + b"3", status=422)
        self.assertEqual(late["row"], 501)
        self.assertEqual(late["record_number"], 501)
        self.assertEqual(len(late["request_id"]), 32)
        self.assertNotEqual(late["message"], "")
        c.upload(SAMPLE, filename="../file.csv", status=422)
        c.request("POST", "/projects", {"name": "   "}, status=422)
        self.assertEqual(c.request("GET", "/projects"), [])
        self.assertFalse(any((self.root / "staging").iterdir()))

    def test_limits_and_origin(self):
        c = self.enterContext(local_server(self.root / "small", Limits(32, 2, 2)))
        self.assertEqual(c.upload(b"a" * 33, status=413)["code"], "size_limit")
        chunks = iter([b"x,y\n", b"a,b\n" * 7, b"0,1\n"])
        self.assertEqual(c.upload(chunks, status=413)["code"], "size_limit")
        self.assertFalse(any((self.root / "small" / "staging").iterdir()))
        self.assertEqual(c.upload(b"a,b,c\n1,2,3", status=422)["code"], "column_limit")
        self.assertEqual(c.upload(b"a,b\n1,2\n3,4\n5,6", status=422)["code"], "row_limit")
        c.request(
            "POST",
            "/projects",
            {"name": "test"},
            status=403,
            headers={"Origin": "http://example.test"},
        )
        c.request("GET", "/projects", status=403, headers={"Host": "example.test"})

    def test_page_crosses_parquet_groups(self):
        c = self.client
        p = c.upload(("n,v\n" + "".join(f"{i},000{i}\n" for i in range(1, 8210))).encode())
        self.assertEqual(len(p["sample"]), 20)
        refs = c.confirm(p, name="Cross group")
        base = "/projects/{projectId}/datasets/{datasetId}/versions/1/rows".format(**refs)
        page = c.request("GET", base + "?offset=8180")
        self.assertEqual(page["rows"][0], ["8181", "0008181"])
        self.assertEqual(page["rows"][-1], ["8209", "0008209"])
        self.assertEqual(len(page["rows"]), 29)
        c.request("GET", base + "?limit=51", status=422)
