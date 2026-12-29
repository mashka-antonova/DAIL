"""No account, network or real user files. Execute the SQL against synthetic Parquet."""

import json
import unittest
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pyarrow as pa
import pyarrow.parquet as pq

from server.analyst.sql.plan import SqlError
from server.analyst.sql.sandbox import Sandbox, inspect_links


class AnalystQueries(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.sources = {}
        self.write(
            "t1",
            [
                ("N", "A", "u1", "3,25", "2024-01-03"),
                ("N", "A", "u1", " 1 000,5 ", "04.01.2024"),
                ("N", "B", "u2", "7", "2024-02-01"),
                ("N", "B", "u3", "bad", "2024-02-02"),
                ("S", "A", "u4", " ", "2024-04-04"),
                ("S", "C", "u4", "-5", "bad"),
                (" ", "B", "u3", "", ""),
            ],
        )
        self.write("t2", [("North", "N"), ("South", "S"), ("West", "W"), ("Other", "")])

    def write(self, name, rows):
        path = self.root / (name + ".parquet")
        pq.write_table(
            pa.table({f"c{i}": col for i, col in enumerate(zip(*rows, strict=True))}), path
        )
        self.sources[name] = path

    def open(self, check=lambda: None, hidden=None):
        return self.enterContext(Sandbox(self.sources, check, hidden))

    def test_group_labels_allow_only_short_literal_prefixes_or_suffixes(self):
        box = self.open()
        rows = box.execute("SELECT 'Group ' || c0, c1 || '!' FROM t1 WHERE c0 = 'S' ORDER BY c1")[
            "rows"
        ]
        self.assertEqual(rows, [["Group S", "A!"], ["Group S", "C!"]])
        for expression in ("c0 || c1", "c0 || '" + "x" * 65 + "'"):
            with (
                self.subTest(expression=expression),
                self.assertRaisesRegex(SqlError, "short literal"),
            ):
                box.inspect(f"SELECT {expression} FROM t1")

    def test_parent_values_cannot_be_summed_over_repeating_lines(self):
        self.write("t1", [("A", "30"), ("B", "15")])
        self.write("t2", [("A", "10"), ("A", "20"), ("B", "15")])
        box = self.open()
        for join in (" FROM t1 o JOIN t2 i ON i.c0=o.c0", " FROM t2 i JOIN t1 o ON o.c0=i.c0"):
            for metric in ("sum", "avg"):
                with self.assertRaisesRegex(SqlError, "duplicates measures"):
                    box.inspect(f"SELECT {metric}(num(o.c1))" + join)
            sql = "SELECT sum(CASE WHEN o.c0 = 'A' THEN num(i.c1) ELSE 0 END)" + join
            box.inspect(sql)
            self.assertEqual(box.execute(sql)["rows"], [[30]])

    def test_composite_key_count_preserves_pairs_and_null_policy(self):
        box = self.open()
        q = "SELECT count(DISTINCT (c0,c1)) FROM t1 WHERE c0 IS NOT NULL AND c1 IS NOT NULL"
        self.assertEqual(box.execute(q)["rows"], [[4]])
        with self.assertRaisesRegex(SqlError, "scalar"):
            box.execute("SELECT (c0,c1) FROM t1")

    def test_repeated_parent_amounts_through_projection_and_unqualified_field(self):
        self.write("t1", [("A", "100"), ("B", "20")])
        self.write("t2", [("A",), ("A",), ("B",)])
        self.write("t3", [("A", "60"), ("A", "40"), ("B", "20")])
        box = self.open()
        joined = " FROM t1 o JOIN t2 i ON o.c0=i.c0"
        # A naive sum counts the first order twice, producing 220 rather than 120.
        for sql in [
            "SELECT sum(num(c1))" + joined,
            "SELECT avg(x) FROM (SELECT num(o.c1) x" + joined + ") r",
            "SELECT sum(x) FROM (SELECT num(o.c1)" + joined + ") r(x)",
            "WITH lines AS (SELECT o.*" + joined + ") SELECT sum(num(c1)) FROM lines",
            "WITH lines(x) AS (SELECT num(o.c1)" + joined + ") SELECT sum(x) FROM lines",
            "WITH raw AS (SELECT o.c1 AS amount"
            + joined
            + "), lines AS (SELECT num(amount) x FROM raw) SELECT round(sum(x),2) FROM lines",
        ]:
            with self.subTest(sql=sql), self.assertRaisesRegex(SqlError, "duplicates measures"):
                box.inspect(sql)
        deduplicated = "SELECT sum(num(c1)) FROM (SELECT DISTINCT o.c0, o.c1" + joined + ") x"
        box.inspect(deduplicated)
        self.assertEqual(box.execute(deduplicated)["rows"], [[120]])
        details = (
            "WITH lines AS (SELECT i.* FROM t1 o JOIN t3 i ON o.c0=i.c0) "
            "SELECT sum(num(c1)) FROM lines"
        )
        box.inspect(details)
        self.assertEqual(box.execute(details)["rows"], [[120]])

    def test_only_parent_keys_collapse_the_repeated_order_amount(self):
        self.write("t1", [("A", "100"), ("B", "20")])
        self.write("t2", [("A", "1"), ("A", "2"), ("B", "1")])
        box = self.open()
        joined = " FROM t1 o JOIN t2 i ON o.c0=i.c0"

        def total(inner):
            return f"SELECT sum(num(price)) FROM ({inner}) x"

        mixed = "o.c0, o.c1 price, i.c1 line"
        for inner in [
            f"SELECT DISTINCT {mixed}" + joined,
            f"SELECT DISTINCT ON (o.c0,i.c1) {mixed}" + joined,
            f"SELECT {mixed}" + joined + " GROUP BY o.c0, o.c1, i.c1",
            f"SELECT {mixed}" + joined + " GROUP BY 1, price, line",
            f"SELECT {mixed}" + joined + " GROUP BY ALL",
            "SELECT o.c0,o.c1 price" + joined + " GROUP BY o.c0,o.c1,i.c1",
            "SELECT DISTINCT o.c0,o.c1 price,row_number() OVER () n" + joined,
            "SELECT DISTINCT o.c0,o.c1 price,CASE WHEN i.c1='1' THEN 0 ELSE 1 END flag" + joined,
        ]:
            with self.subTest(inner=inner), self.assertRaisesRegex(SqlError, "duplicates measures"):
                box.inspect(total(inner))
        for inner in [
            "SELECT DISTINCT o.c0, o.c1 price" + joined,
            "SELECT o.c0, o.c1 price" + joined + " GROUP BY 1, price",
            "SELECT o.c0, o.c1 price" + joined + " GROUP BY ALL",
            "SELECT o.c0, o.c1 price, count(i.c1) n" + joined + " GROUP BY ALL",
            "SELECT o.c0, o.c1 price, count(i.c1) n" + joined + " GROUP BY o.c0,o.c1",
            f"SELECT DISTINCT ON (o.c0) {mixed}" + joined,
        ]:
            with self.subTest(inner=inner):
                box.inspect(total(inner))
                self.assertEqual(box.execute(total(inner))["rows"], [[120]])

    def test_aggregate_precision_calendar_and_unicode_whitespace(self):
        self.write(
            "t1",
            [
                ("999999999999999999", "0000-01-01", "\u2003"),
                ("-999999999999999998", "01.01.0000 12:00", "\v"),
                ("", "29.02.2024T15:22:33.123456", "\u2009 3,60\u2009"),
            ],
        )
        box = self.open()
        result = box.execute("""
            SELECT median(num(c0)), count(day_value(c1)), count(stamp_value(c1)),
                   max(stamp_value(c1)), count(c2), sum(num(c2)) FROM t1
        """)
        self.assertEqual(result["rows"], [[0.5, 1, 1, "2024-02-29T15:22:33.123456", 1, 3.6]])
        self.write("t2", [("0.000000000001",), ("0.000000000002",)])
        self.assertEqual(box.execute("SELECT median(num(c0)) FROM t2")["rows"], [[1.5e-12]])

    def test_projection_reads_only_needed_columns_without_reusing_stale_values(self):
        box = self.open(hidden={"t1": {"c2"}})
        with patch.object(
            pq.ParquetFile, "iter_batches", autospec=True, side_effect=pq.ParquetFile.iter_batches
        ) as batches:
            self.assertEqual(box.execute("SELECT count(*) FROM t1")["rows"], [[7]])
            batches.assert_not_called()
            sql = """SELECT sum(CASE WHEN c1='A' THEN num(c3) END)
                     FROM t1 WHERE day_value(c4) < '2024-02-01'"""
            self.assertEqual(box.execute(sql)["rows"], [[1003.75]])
            self.assertEqual(batches.call_args.kwargs["columns"], ["c1", "c3", "c4"])
            self.assertEqual(box.execute("SELECT max(num(c3)) FROM t1")["rows"], [[1000.5]])
            self.assertEqual(batches.call_count, 1)
            self.assertEqual(box.execute('SELECT count("C0"), count(c2) FROM t1')["rows"], [[6, 0]])
            self.assertEqual(batches.call_args.kwargs["columns"], ["c0"])
            self.assertEqual(
                box.execute("SELECT * FROM t1 ORDER BY c0, c3 LIMIT 1")["rows"],
                [["N", "A", None, " 1 000,5 ", "04.01.2024"]],
            )
            self.assertEqual(batches.call_args.kwargs["columns"], ["c0", "c1", "c3", "c4"])
            with self.assertRaises(SqlError):
                box.execute("SELECT c99 FROM t1")
            self.assertEqual(box.execute("SELECT count(c3) FROM t1")["rows"], [[5]])

    def test_only_direct_fields_get_source_headings(self):
        with Sandbox(
            self.sources, lambda: None, headings={"t1": {"c0": "city", "c1": "genre"}}
        ) as box:
            result = box.execute(
                "SELECT x.c0, x.c1 AS category, count(*) AS n FROM t1 x GROUP BY 1,2"
            )
            self.assertEqual(result["displayColumns"], ["city", "category", "n"])
            for sql in [
                "SELECT c0 AS c1 FROM t1",
                "SELECT upper(c0) AS c0 FROM t1",
                "SELECT c0, c1 AS city FROM t1",
                "SELECT c0 FROM (SELECT c1 AS c0 FROM t1) x",
                "WITH x AS (SELECT c1 AS c0 FROM t1) SELECT c0 FROM x",
            ]:
                self.assertNotIn("displayColumns", box.execute(sql))

    def test_local_timestamps_and_elapsed_time(self):
        self.write(
            "t1",
            [
                ("2017-05-01 23:53:00", "2017-05-02T00:25:00.123456"),
                ("01.05.2017 10:00", "01.05.2017 15:00:00"),
                ("31.02.2017 10:00", "2017-05-02T00:25:00Z"),
            ],
        )
        rows = self.open().execute("""
            SELECT stamp_value(c0), stamp_value(c1),
                   date_diff('microsecond', stamp_value(c0), stamp_value(c1)) AS elapsed
            FROM t1 ORDER BY elapsed NULLS LAST
        """)["rows"]
        self.assertEqual(
            rows,
            [
                ["2017-05-01T23:53:00", "2017-05-02T00:25:00.123456", 1920123456],
                ["2017-05-01T10:00:00", "2017-05-01T15:00:00", 18000000000],
                [None, None, None],
            ],
        )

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
        self.assertEqual(
            box.execute(query),
            {
                "columns": ["city", "item", "listeners"],
                "rows": [["N", "B", 2], ["S", "A", 1]],
                "truncated": False,
            },
        )
        result = box.execute("""
            SELECT c0, sum(n), median(n), count(*) FILTER(WHERE n IS NULL), min(day_value(c4))
            FROM (SELECT c0, num(c3) AS n, c4 FROM t1) a
            GROUP BY c0 ORDER BY c0 NULLS LAST;
        """)
        self.assertEqual(
            result["rows"],
            [
                ["N", 1010.75, 7, 1, "2024-01-03"],
                ["S", -5, -5, 1, "2024-04-04"],
                [None, None, None, 1, None],
            ],
        )
        aggregated = box.execute("""
            SELECT c0, c1, sum(num(c3)) AS volume FROM t1 WHERE c0 IS NOT NULL
            GROUP BY 1, 2 QUALIFY row_number() OVER (PARTITION BY c0 ORDER BY volume DESC NULLS LAST) = 1
            ORDER BY c0
        """)
        self.assertEqual(aggregated["rows"], [["N", "A", 1003.75], ["S", "C", -5]])

    def test_join_relationship_review_and_actual_calculation(self):
        sql = """SELECT b.c0 city, count(*), sum(num(a.c3)) total FROM t1 AS a
                 LEFT JOIN t2 AS b ON b.c1 = a.c0 GROUP BY b.c0 ORDER BY 1 NULLS LAST"""
        expected = [
            {
                "left": "t1.c0",
                "right": "t2.c1",
                "kind": "many_to_one",
                "leftRows": 7,
                "rightRows": 4,
                "leftUnique": 2,
                "rightUnique": 3,
                "leftBlank": 1,
                "rightBlank": 1,
                "leftMatched": 6,
                "rightMatched": 2,
                "matched": 2,
                "joinedRows": 6,
                "how": "LEFT",
                "outputRows": 7,
                "repeatedLeft": False,
                "repeatedRight": True,
                "fanout": False,
            }
        ]
        box = self.open()
        with self.assertRaises(SqlError):
            box.execute(sql)
        self.assertEqual(box.inspect(sql), expected)
        with self.assertRaises(SqlError):
            box.execute(sql.replace("LEFT", "INNER"))
        self.assertEqual(
            box.execute(sql)["rows"], [["North", 4, 1010.75], ["South", 2, -5], [None, 1, None]]
        )
        fresh = self.open()
        with self.assertRaises(SqlError):
            fresh.execute(sql)
        self.assertEqual(fresh.inspect(sql), expected)
        self.assertEqual(fresh.execute(sql)["rows"], box.execute(sql)["rows"])

    def test_reuse_join_counts_without_reusing_approval_or_exposing_cached_values(self):
        source = " FROM t1 a JOIN t2 b ON a.c0=b.c1"
        count = "SELECT count(*)" + source
        valid = "SELECT sum(num(a.c3))" + source
        repeated = "SELECT sum(num(b.c0))" + source
        sandbox = Sandbox(self.sources, lambda: None)
        with patch("server.analyst.sql.sandbox.inspect_links", wraps=inspect_links) as inspect:
            with sandbox as box:
                (link,) = box.inspect(count)
                self.assertEqual(link["outputRows"], 6)
                link["repeatedRight"] = False
                with self.assertRaisesRegex(SqlError, "Review"):
                    box.execute(valid)
                with self.assertRaisesRegex(SqlError, "duplicates measures"):
                    box.inspect(repeated)
                with self.assertRaisesRegex(SqlError, "Review"):
                    box.execute(repeated)
                self.assertTrue(box.inspect(valid)[0]["repeatedRight"])
                self.assertEqual(box.execute(valid)["rows"], [[1005.75]])
                self.assertEqual(inspect.call_count, 1)
                left = count.replace("JOIN", "LEFT JOIN")
                self.assertEqual(box.inspect(left)[0]["outputRows"], 7)
                self.assertEqual(inspect.call_count, 2)

            # Reopening a sandbox starts a fresh approval cycle.
            with sandbox as box:
                with self.assertRaisesRegex(SqlError, "Review"):
                    box.execute(count)
                box.inspect(count)
                self.assertEqual(inspect.call_count, 3)

    def test_many_to_many_cardinality_and_join_limit(self):
        sql = "SELECT count(*) AS n FROM t1 JOIN t2 ON t1.c0=t2.c1"
        self.write("t2", [("n1", "N"), ("n2", "N"), ("s", "S"), ("empty", " ")])
        box = self.open()
        (link,) = box.inspect(sql)
        self.assertEqual(link["kind"], "many_to_many")
        self.assertEqual(link["joinedRows"], 10)
        self.assertEqual(box.execute(sql)["rows"], [[10]])
        self.write("t1", [("N",)] * 1500)
        self.write("t2", [("n", "N")] * 1500)
        with self.assertRaisesRegex(SqlError, "million"):
            self.open().inspect(sql)

    def test_three_table_revenue_and_independent_detail_tables(self):
        order, other, customer, second = [v * 32 for v in "abcd"]
        self.write("t1", [(order, customer), (other, second)])
        self.write("t2", [(order, "60,00"), (order, "40.00"), (other, "80.25")])
        self.write("t3", [(customer, "SP"), (second, "RJ")])
        self.write("t4", [(order, "80"), (order, "20"), (other, "80.25")])
        query = """SELECT c.c1, sum(num(i.c1)) AS amount
                   FROM t2 i JOIN t1 o ON o.c0=i.c0 JOIN t3 c ON c.c0=o.c1
                   GROUP BY 1 ORDER BY amount DESC"""
        box = self.open()
        with self.assertRaisesRegex(SqlError, "Review"):
            box.execute(query)
        first, last = box.inspect(query)
        self.assertEqual(first["kind"], "many_to_one")
        self.assertEqual(
            (last["via"], last["chainRows"], last["fanout"]), ("t2.c0=t1.c0", 3, False)
        )
        # With one order per customer, the customer still repeats for its two positions.
        self.assertEqual(last["kind"], "one_to_one")
        self.assertTrue(last["repeatedRight"])
        self.assertEqual(box.execute(query)["rows"], [["SP", 100], ["RJ", 80.25]])
        with self.assertRaisesRegex(SqlError, "Review"):
            box.execute(query.replace("JOIN t3", "LEFT JOIN t3"))
        with self.assertRaisesRegex(SqlError, "hidden"):
            self.open(hidden={"t3": {"c0"}}).inspect(query)

        # Two positions and two payments on one order form four pairs.
        # Safe diagnostics remain available, but not the inflated sum of 280.25.
        direct = " FROM t2 i JOIN t4 p ON i.c0=p.c0"
        chain = " FROM t1 o JOIN t2 i ON i.c0=o.c0 JOIN t4 p ON p.c0=o.c0"
        for source in (direct, chain):
            check = "SELECT count(*), count(DISTINCT i.c0)" + source
            self.assertTrue(box.inspect(check)[-1]["fanout"])
            self.assertEqual(box.execute(check)["rows"], [[5, 2]])
            for aggregate in ("sum", "avg", "mean"):
                with self.assertRaisesRegex(SqlError, "Join duplicates measures"):
                    box.inspect(f"SELECT round({aggregate}(num(i.c1)),2)" + source)
        for table in ("t2", "t4"):
            self.assertEqual(box.execute(f"SELECT sum(num(c1)) FROM {table}")["rows"], [[180.25]])

    def test_chain_cardinality_with_nulls_orphans_and_both_possible_middle_tables(self):
        self.write("t1", [("a", "I"), ("a", "J"), ("b", "I"), ("c", "J"), ("", "K")])
        self.write("t2", [("a", "I"), ("b", "J"), ("b", "K"), ("d", "J"), ("", "K")])
        self.write("t3", [("I",), ("I",), ("J",), ("",)])
        box = self.open()
        for mid, first, last in product(("a", "b"), ("LEFT", "INNER"), ("LEFT", "INNER")):
            sql = (
                f"SELECT count(*) FROM t1 a {first} JOIN t2 b ON a.c0=b.c0 "
                f"{last} JOIN t3 c ON {mid}.c1=c.c0"
            )
            with self.subTest(sql=sql):
                start, end = box.inspect(sql)
                self.assertEqual(start["outputRows"], 6 if first == "LEFT" else 4)
                actual = box.execute(sql)["rows"][0][0]
                self.assertEqual(end["chainRows"], actual)
                self.assertEqual(end["outputRows"], actual)

    def test_no_matching_keys_chain_limit_and_unrelated_duplicate_keys(self):
        self.write("t1", [("k", "p")])
        self.write("t2", [("k",)] * 1500)
        self.write("t3", [("p",)] * 1500)
        sql = "SELECT count(*) FROM t1 JOIN t2 ON t1.c0=t2.c0 JOIN t3 ON t3.c0=t1.c1"
        with self.assertRaisesRegex(SqlError, "million"):
            self.open().inspect(sql)  # 1,500 on both edges but 2,250,000 in the chain.
        self.write("t1", [("a", "X"), ("b", "Y"), ("b", "Y")])
        self.write("t2", [("a",), ("c",), ("c",)])
        self.write("t3", [("Y",)])
        box = self.open()
        with self.assertRaisesRegex(SqlError, "No matching keys"):
            box.inspect(sql)  # Each pair overlaps, but no common path survives.
        with self.assertRaisesRegex(SqlError, "No matching keys"):
            box.inspect("SELECT count(*) FROM t1 LEFT JOIN t3 ON t1.c0=t3.c0")
        good = "SELECT sum(1) FROM t1 JOIN t2 ON t1.c0=t2.c0"
        (link,) = box.inspect(good)
        self.assertEqual(link["kind"], "many_to_many")
        self.assertFalse(link["fanout"])
        self.assertEqual(box.execute(good)["rows"], [[1]])

    def test_hidden_values_are_unavailable_even_in_projections(self):
        box = self.open(hidden={"t1": {"c2", "c4"}, "t2": {"c0", "c1"}})
        self.assertEqual(
            box.execute("SELECT count(c2), max(c4), count(c0), count(*) FROM t1")["rows"],
            [[0, None, 6, 7]],
        )
        self.assertEqual(box.execute("SELECT * FROM t2")["rows"], [[None, None]] * 4)
        with self.assertRaises(SqlError):
            box.inspect("SELECT count(*) FROM t1 JOIN t2 ON t1.c0=t2.c1")

    def test_unsupported_sources_statements_and_joins(self):
        self.write("t3", [("N",)])
        self.write("t4", [("N",)])
        box = self.open()
        for sql in (
            "UPDATE t1 SET c1='X'",
            "DROP TABLE t1",
            "SET threads=4",
            "SELECT count(*) FROM t1; SELECT c0 FROM t2",
            "SELECT * FROM t9",
            "SELECT * FROM information_schema.tables",
            "SELECT c1, current_setting('threads') FROM t1",
            "SELECT * FROM range(2)",
            "SELECT * FROM read_parquet('synthetic.parquet')",
            "SELECT * FROM t1 JOIN t2 ON t1.c0 <> t2.c1",
            "SELECT * FROM t1 JOIN t2 ON t1.c0=t1.c1",
            "SELECT * FROM t1 JOIN t2 ON t1.c0=t2.c1 OR t1.c1=t2.c1",
            "SELECT * FROM t1 JOIN t2 USING(c0)",
            "SELECT * FROM t1 a JOIN t1 b ON a.c0=b.c0",
            "SELECT * FROM t1 CROSS JOIN t2",
            "SELECT * FROM t1,t2",
            "SELECT c1 FROM t1 UNION ALL SELECT c1 FROM t2",
            "SELECT (SELECT c1 FROM t2) FROM t1",
            "WITH other AS (SELECT * FROM t2) SELECT * FROM t1 JOIN other ON t1.c0=other.c1",
            "WITH t1 AS (SELECT * FROM t2) SELECT * FROM t1",
            "WITH hidden AS (SELECT * FROM range(3)) SELECT * FROM hidden",
            "SELECT count(*) FROM t1 AS a(c4) JOIN t2 b ON a.c4=b.c0",
            "SELECT * FROM t1 JOIN t2 ON t1.c0=t2.c1 JOIN t3 ON t1.c0=t2.c1",
            "SELECT * FROM t1 JOIN t2 ON t1.c0=t2.c1 JOIN t3 ON t1.c0<>t3.c0",
            "SELECT * FROM t1 JOIN t2 ON t1.c0=t2.c1 JOIN t1 a ON a.c0=t2.c1",
            "SELECT * FROM t1 JOIN t2 ON t1.c0=t2.c1 JOIN t3 t2 ON t1.c0=t2.c0",
            "SELECT * FROM t1 JOIN t2 ON t1.c0=t2.c1 JOIN t3 ON t1.c0=t3.c0 JOIN t4 ON t3.c0=t4.c0",
        ):
            with self.subTest(sql=sql), self.assertRaises(SqlError):
                box.inspect(sql)
        # Ordinary text resembling SQL is not a second statement.
        result = box.execute("SELECT count(*) AS n FROM t1 WHERE c0 <> 'x; SELECT'")
        self.assertEqual(result["rows"], [[6]])
        self.assertFalse(
            box.db.sql("SELECT current_setting('enable_external_access')").fetchall()[0][0]
        )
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
        self.assertEqual(
            box.execute("WITH строки AS (SELECT * FROM t1) SELECT count(*) FROM строки")["rows"],
            [[130]],
        )

    def test_deadline_and_cancellation(self):
        box = self.open()
        with (
            patch("server.analyst.sql.sandbox.TIMEOUT", 0),
            self.assertRaisesRegex(SqlError, "time limit"),
        ):
            box.execute("SELECT count(*) FROM t1")

        class Cancelled(Exception):
            pass

        def cancel():
            raise Cancelled

        box.check = cancel
        with self.assertRaises(Cancelled):
            box.execute("SELECT count(*) FROM t1")
