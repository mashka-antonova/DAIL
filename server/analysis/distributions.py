"""Exact distributions and record pages for one immutable snapshot."""

from contextlib import contextmanager

import duckdb
from fastapi import APIRouter, Query

from server.core.errors import Problem
from server.projects.import_csv import PAGE_SIZE

TOP = 10
LABEL_LENGTH = 4096


@contextmanager
def _source(catalog, data, column_id):
    # Only generated physical field IDs enter the SQL. A rename changes the
    # display name, never the ID or the order of the records in the snapshot.
    fields = [f"c{i}" for i in range(len(data["columns"]))]
    if column_id not in fields:
        raise Problem("invalid")
    path = catalog.snapshot(data)
    if not path.is_file():
        raise Problem("storage", 503)
    try:
        with duckdb.connect(
            config={
                "threads": 2,
                "memory_limit": "384MB",
                "autoinstall_known_extensions": False,
                "autoload_known_extensions": False,
            }
        ) as db:
            db.read_parquet(str(path), file_row_number=True).create_view("src")
            yield db, fields
    except duckdb.Error as exc:
        raise Problem("storage", 503) from exc


def _frequencies(column):
    # The rank resolves to the same category in the chart and its drill-down.
    # No user value is embedded in a URL, even for long, sensitive text.
    return f"""SELECT {column} AS v, count(*) AS n FROM src
               WHERE {column} <> '' GROUP BY {column} ORDER BY n DESC, v ASC"""


def distribution(catalog, data, column_id):
    with _source(catalog, data, column_id) as (db, fields):
        counts = ", ".join(f"count(*) FILTER (WHERE {c}='')" for c in fields)
        total, *missing = db.execute(f"SELECT count(*), {counts} FROM src").fetchone()
        points = db.execute(
            f"""SELECT left(v, ?), n, length(v)>? FROM ({_frequencies(column_id)} LIMIT {TOP})""",
            [LABEL_LENGTH, LABEL_LENGTH],
        ).fetchall()
    categories = [
        {"bucket": str(rank), "value": v, "count": n, "truncated": truncated}
        for rank, (v, n, truncated) in enumerate(points, 1)
    ]
    return {
        "version": data["version"],
        "columnId": column_id,
        "total": total,
        "missing": missing,
        "categories": categories,
        "other": total - missing[fields.index(column_id)] - sum(p["count"] for p in categories),
    }


def records(catalog, data, column_id, bucket, offset, limit):
    with _source(catalog, data, column_id) as (db, fields):
        args = []
        if bucket == "missing":
            condition = f"{column_id}=''"
        elif bucket == "other":
            condition = f"""{column_id}<>'' AND {column_id} NOT IN
                (SELECT v FROM ({_frequencies(column_id)} LIMIT {TOP}))"""
        else:
            condition = f"""{column_id} IN
                (SELECT v FROM ({_frequencies(column_id)} LIMIT 1 OFFSET ?))"""
            args.append(int(bucket) - 1)
        # Keep only record numbers while filtering. Retrieve other columns
        # only for the requested page, without renumbering after filtering.
        db.execute(
            f"CREATE TEMP TABLE matches AS SELECT file_row_number FROM src WHERE {condition}",
            args,
        )
        total = db.execute("SELECT count(*) FROM matches").fetchone()[0]
        rows = db.execute(
            f"""SELECT file_row_number+1, {",".join(fields)}
                FROM src JOIN (SELECT file_row_number FROM matches ORDER BY file_row_number
                LIMIT ? OFFSET ?) USING(file_row_number) ORDER BY file_row_number""",
            [limit, offset],
        ).fetchall()
    return {
        "total": total,
        "offset": offset,
        "rows": [{"id": row[0], "values": row[1:]} for row in rows],
    }


def router(catalog):
    routes = APIRouter(
        prefix="/api/v1/projects/{project_id}/datasets/{dataset_id}/versions/{version_id}/distributions"
    )

    @routes.get("")
    def summary(project_id: str, dataset_id: str, version_id: int, column_id: str):
        data = catalog.dataset(project_id, dataset_id, version_id)
        return distribution(catalog, data, column_id)

    @routes.get("/rows")
    def page(
        project_id: str,
        dataset_id: str,
        version_id: int,
        column_id: str,
        bucket: str = Query(pattern=r"^(?:[1-9]|10|other|missing)$"),
        offset: int = Query(0, ge=0, le=1_000_000),
        limit: int = Query(PAGE_SIZE, ge=1, le=PAGE_SIZE),
    ):
        data = catalog.dataset(project_id, dataset_id, version_id)
        return records(catalog, data, column_id, bucket, offset, limit)

    return routes
