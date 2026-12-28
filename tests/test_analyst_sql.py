"""No account, network or real user files. Execute the SQL against synthetic Parquet."""
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pyarrow as pa
import pyarrow.parquet as pq

from server.analyst_sql import Sandbox, SqlError


class AnalystQueries(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.sources = {}
        self.write("t1", [
            ("N", "A", "u1", "3,25", "2024-01-03"),
            ("N", "A", "u1", " 1 000,5 ", "04.01.2024"),
            ("N", "B", "u2", "7", "2024-02-01"),
            ("N", "B", "u3", "bad", "2024-02-02"),
            ("S", "A", "u4", " ", "2024-04-04"),
            ("S", "C", "u4", "-5", "bad"),
            (" ", "B", "u3", "", ""),
        ])
        self.write("t2", [("North", "N"), ("South", "S"), ("West", "W"), ("Other", "")])

    def write(self, name, rows):
        path = self.root / (name + ".parquet")
        pq.write_table(pa.table({f"c{i}": col for i, col in enumerate(zip(*rows))}), path)
        self.sources[name] = path

    def open(self, check=lambda: None, hidden=None):
        return self.enterContext(Sandbox(self.sources, check, hidden))

    def test_measures_dates_subqueries_and_windows(self):
        box = self.open()
        query = """
            WITH counts AS (
                SELECT c0 city, c1 item, count(DISTINCT c2) listeners
                FROM t1 WHERE c0 IS NOT NULL GROUP BY c0, c1
            ), ranked AS (
                SELECT *, row_number() OVER (PARTITION BY city ORDER BY listeners DESC, item) AS pos
                FROM counts
            )
            SELECT city, item, listeners FROM ranked WHERE pos = 1 ORDER BY city
        """
        self.assertEqual(box.inspect(query), [])
        self.assertEqual(box.execute(query), {
            "columns": ["city", "item", "listeners"], "rows": [["N", "B", 2], ["S", "A", 1]],
            "truncated": False,
        })
        result = box.execute("""
            SELECT c0, sum(n), median(n), count(*) FILTER(WHERE n IS NULL), min(day_value(c4))
            FROM (SELECT c0, num(c3) AS n, c4 FROM t1) a
            GROUP BY c0 ORDER BY c0 NULLS LAST;
        """)
        self.assertEqual(result["rows"], [
            ["N", 1010.75, 7, 1, "2024-01-03"], ["S", -5, -5, 1, "2024-04-04"],
            [None, None, None, 1, None],
        ])
        aggregated = box.execute("""
            SELECT c0, c1, sum(num(c3)) AS volume FROM t1 WHERE c0 IS NOT NULL
            GROUP BY 1, 2 QUALIFY row_number() OVER (PARTITION BY c0 ORDER BY volume DESC NULLS LAST) = 1
            ORDER BY c0
        """)
        self.assertEqual(aggregated["rows"], [["N", "A", 1003.75], ["S", "C", -5]])

    def test_join_relationship_review_and_actual_calculation(self):
        sql = """SELECT b.c0 city, count(*), sum(num(a.c3)) total FROM t1 AS a
                 LEFT JOIN t2 AS b ON b.c1 = a.c0 GROUP BY b.c0 ORDER BY 1 NULLS LAST"""
        expected = [{
            "left": "t1.c0", "right": "t2.c1", "kind": "many_to_one",
            "leftRows": 7, "rightRows": 4, "leftUnique": 2, "rightUnique": 3,
            "leftBlank": 1, "rightBlank": 1, "leftMatched": 6, "rightMatched": 2,
            "matched": 2, "joinedRows": 6, "how": "LEFT",
        }]
        box = self.open()
        with self.assertRaises(SqlError):
            box.execute(sql)
        self.assertEqual(box.inspect(sql), expected)
        with self.assertRaises(SqlError):
            box.execute(sql.replace("LEFT", "INNER"))
        self.assertEqual(box.execute(sql)["rows"],
                         [["North", 4, 1010.75], ["South", 2, -5], [None, 1, None]])
        fresh = self.open()
        with self.assertRaises(SqlError):
            fresh.execute(sql)
        self.assertEqual(fresh.inspect(sql), expected)
        self.assertEqual(fresh.execute(sql)["rows"], box.execute(sql)["rows"])

    def test_many_to_many_cardinality_and_join_limit(self):
        sql = "SELECT count(*) AS n FROM t1 JOIN t2 ON t1.c0=t2.c1"
        self.write("t2", [("n1", "N"), ("n2", "N"), ("s", "S"), ("empty", " ")])
        box = self.open()
        link, = box.inspect(sql)
        self.assertEqual(link["kind"], "many_to_many")
        self.assertEqual(link["joinedRows"], 10)
        self.assertEqual(box.execute(sql)["rows"], [[10]])
        self.write("t1", [("N",)] * 1500)
        self.write("t2", [("n", "N")] * 1500)
        with self.assertRaisesRegex(SqlError, "million"):
            self.open().inspect(sql)

    def test_hidden_values_are_unavailable_even_in_projections(self):
        box = self.open(hidden={"t1": {"c2", "c4"}, "t2": {"c0", "c1"}})
        self.assertEqual(box.execute("SELECT count(c2), max(c4), count(c0), count(*) FROM t1")["rows"],
                         [[0, None, 6, 7]])
        self.assertEqual(box.execute("SELECT * FROM t2")["rows"], [[None, None]] * 4)
        with self.assertRaises(SqlError):
            box.inspect("SELECT count(*) FROM t1 JOIN t2 ON t1.c0=t2.c1")

    def test_unsupported_sources_statements_and_joins(self):
        box = self.open()
        for sql in (
            "UPDATE t1 SET c1='X'", "DROP TABLE t1", "SET threads=4",
            "SELECT count(*) FROM t1; SELECT c0 FROM t2",
            "SELECT * FROM t9", "SELECT * FROM information_schema.tables",
            "SELECT c1, current_setting('threads') FROM t1", "SELECT * FROM range(2)",
            "SELECT * FROM read_parquet('synthetic.parquet')",
            "SELECT * FROM t1 JOIN t2 ON t1.c0 <> t2.c1",
            "SELECT * FROM t1 JOIN t2 ON t1.c0=t1.c1",
            "SELECT * FROM t1 JOIN t2 ON t1.c0=t2.c1 OR t1.c1=t2.c1",
            "SELECT * FROM t1 JOIN t2 USING(c0)",
            "SELECT * FROM t1 a JOIN t1 b ON a.c0=b.c0",
            "SELECT * FROM t1 CROSS JOIN t2", "SELECT * FROM t1,t2",
            "SELECT c1 FROM t1 UNION ALL SELECT c1 FROM t2",
            "SELECT (SELECT c1 FROM t2) FROM t1",
            "WITH other AS (SELECT * FROM t2) SELECT * FROM t1 JOIN other ON t1.c0=other.c1",
            "WITH t1 AS (SELECT * FROM t2) SELECT * FROM t1",
            "WITH hidden AS (SELECT * FROM range(3)) SELECT * FROM hidden",
            "SELECT count(*) FROM t1 AS a(c4) JOIN t2 b ON a.c4=b.c0",
        ):
            with self.subTest(sql=sql), self.assertRaises(SqlError):
                box.inspect(sql)
        # Ordinary text resembling SQL is not a second statement.
        result = box.execute("SELECT count(*) AS n FROM t1 WHERE c0 <> 'x; SELECT'")
        self.assertEqual(result["rows"], [[6]])
        self.assertFalse(box.db.sql("SELECT current_setting('enable_external_access')").fetchall()[0][0])
        self.assertTrue(box.db.sql("SELECT current_setting('lock_configuration')").fetchall()[0][0])

    def test_result_size_precision_and_safe_errors(self):
        self.write("t1", [("a" * 300, "9007199254740993")] * 130)
        box = self.open()
        result = box.execute("SELECT c0, num(c1) exact_value FROM t1")
        self.assertTrue(result["truncated"])
        self.assertEqual(len(result["rows"]), 100)
        self.assertEqual(result["rows"][0], ["a" * 255 + "…", "9007199254740993"])
        json.dumps(result, allow_nan=False)
        with self.assertRaises(SqlError):
            box.execute("SELECT " + ", ".join("c0" for _ in range(21)) + " FROM t1")
        with self.assertRaises(SqlError) as err:
            box.execute("SELECT CAST(c0 AS BIGINT) FROM t1")
        self.assertNotIn("aaaa", str(err.exception))
        self.assertNotIn(str(self.root), str(err.exception))
        with self.assertRaises(SqlError):
            box.execute("SELECT sum(num(c1))/0 FROM t1")
        # A failed expression must not leave the next query in an aborted transaction.
        self.assertEqual(box.execute("WITH строки AS (SELECT * FROM t1) SELECT count(*) FROM строки")["rows"],
                         [[130]])

    def test_deadline_and_cancellation(self):
        box = self.open()
        with patch("server.analyst_sql.TIMEOUT", 0), self.assertRaisesRegex(SqlError, "time limit"):
            box.execute("SELECT count(*) FROM t1")

        class Cancelled(Exception):
            pass

        def cancel():
            raise Cancelled

        box.check = cancel
        with self.assertRaises(Cancelled):
            box.execute("SELECT count(*) FROM t1")
