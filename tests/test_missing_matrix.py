"""Cross-check compact audit masks against straightforward Python counts."""

import unittest
from collections import Counter

import duckdb

from server.quality.missing import missing_matrix


class MissingPatterns(unittest.TestCase):
    def compare_rows(self, rows, width, markers):
        expected = [tuple(cell in markers for cell in row) for row in rows]
        fields = [set(i for i, row in enumerate(expected) if row[j]) for j in range(width)]
        profiles = [
            {"missing": len(field), "empty": sum(r[i] == "" for r in rows)}
            for i, field in enumerate(fields)
        ]
        with duckdb.connect(config={"threads": 2}) as db:
            declarations = ", ".join(f"c{i} VARCHAR" for i in range(width))
            db.execute(f"CREATE TABLE src(rid BIGINT, {declarations})")
            if rows:
                values = ", ".join("?" for _ in range(width + 1))
                db.executemany(
                    f"INSERT INTO src VALUES({values})",
                    [[i, *row] for i, row in enumerate(rows, 1)],
                )
            for i in range(width):
                db.execute(f"CREATE TABLE p{i}(v VARCHAR, missing BOOLEAN)")
                db.executemany(
                    f"INSERT INTO p{i} VALUES (?,?)",
                    [(v, v in markers) for v in ("", "NA", "value")],
                )
            result = missing_matrix(db, profiles, len(rows), lambda: None)
            stored = db.execute("SELECT rid, mask, n FROM pattern_rows ORDER BY rid").fetchall()

        masks = ["".join("1" if flag else "0" for flag in row) for row in expected]
        self.assertEqual(stored, [(i, s, s.count("1")) for i, s in enumerate(masks, 1)])
        self.assertEqual(result["heat"], [[len(a & b) for b in fields] for a in fields])
        distribution = Counter(map(sum, expected))
        self.assertEqual(result["distribution"], [distribution[i] for i in range(width + 1)])
        self.assertEqual(result["complete"], distribution[0])
        self.assertEqual(result["total"], sum(map(len, fields)))
        self.assertEqual(result["emptyRows"], sum(not any(row) for row in rows))
        counts = Counter(s for s in masks if "1" in s)
        ordered = sorted(counts, key=lambda s: (-counts[s], s))
        self.assertEqual(
            result["patterns"],
            [
                {"columns": [i for i, flag in enumerate(s) if flag == "1"], "count": counts[s]}
                for s in ordered[:50]
            ],
        )

    def test_constant_columns_and_no_observations(self):
        for rows in ([], [["value", "NA"]] * 9, [["", ""], ["", ""]]):
            with self.subTest(count=len(rows)):
                self.compare_rows(rows, 2, {"", "NA"})

    def test_same_count_different_cells_and_excluded_empty_strings(self):
        self.compare_rows([["", "NA"], ["NA", ""], ["value", "value"]], 2, {"NA"})

    def test_interleaved_constants_across_mask_and_arrow_batches(self):
        # 26 varying columns, constant columns in the middle and at each end.
        rows = [
            [
                "value",
                *["" if i % (k + 2) else "NA" for k in range(12)],
                "NA",
                "value",
                *["NA" if (i + k) % 4 else "value" for k in range(14)],
                "NA",
            ]
            for i in range(37)
        ]
        self.compare_rows(rows, 30, {"NA"})
