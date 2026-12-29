"""Project lists and individual table lookups must describe the same version."""

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from server.core.errors import Problem
from server.projects.catalog import Catalog
from server.projects.metadata import active_datasets


class ActiveVersions(unittest.TestCase):
    def setUp(self):
        self.catalog = Catalog(Path(self.enterContext(TemporaryDirectory())))
        self.project = self.catalog.create("sample", "")
        with self.catalog.connection() as db:
            for index in range(4):
                name = str(index)
                db.execute(
                    "INSERT INTO datasets VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (
                        name,
                        self.project,
                        name,
                        name,
                        json.dumps({"columns": ["password", "price"], "rows": 4}),
                        1 if not index else 2,
                        index,
                    ),
                )
                if index:
                    info = {
                        "columns": ["secret", "amount"],
                        "snapshotSha256": "test",
                        "sensitiveColumns": [0],
                        "sourceRunId": None,
                    }
                    if index == 2:
                        info.update(operation="refresh", source={"sourceVersionId": 2, "rows": 15})
                    db.execute(
                        "INSERT INTO table_versions VALUES (?, 2, 1, 'later', ?)",
                        (name, json.dumps(info)),
                    )

    def test_one_read_across_original_prepared_and_replaced_tables(self):
        expected = [self.catalog.dataset(self.project, str(i)) for i in range(4)]
        queries = []
        with self.catalog.connection() as db:
            db.set_trace_callback(queries.append)
            self.assertEqual(active_datasets(db, self.project), expected)
        self.assertEqual(len(queries), 1)
        self.assertEqual(self.catalog.project(self.project)["datasets"], expected[::-1])
        self.assertEqual([item["rows"] for item in expected], [4, 4, 15, 4])
        self.assertTrue(all(item["sensitiveColumns"] == [0] for item in expected))

    def test_invalid_or_missing_version_cannot_fall_back_to_original(self):
        for number in (0, -1, 3, 2**31):
            with self.subTest(number=number):
                with self.catalog.connection() as db:
                    db.execute("UPDATE datasets SET activeVersionId=? WHERE id='1'", (number,))
                with self.assertRaisesRegex(Problem, "not_found"):
                    self.catalog.project(self.project)
                with self.assertRaisesRegex(Problem, "not_found"):
                    self.catalog.dataset(self.project, "1")
