"""Local analytical database with stable source record numbers."""

from contextlib import contextmanager
from pathlib import Path

import duckdb

from server.core.errors import Problem


@contextmanager
def database(path: Path, source: Path, *, reading=False):
    if not source.is_file() or (reading and not path.is_file()):
        raise Problem("storage", 503)
    with duckdb.connect(
        str(path),
        read_only=reading,
        config={
            "threads": 2,
            "memory_limit": "640MB",
            "autoinstall_known_extensions": False,
            "autoload_known_extensions": False,
        },
    ) as db:
        # Keep the source outside the result file. The physical record number is
        # assigned by the Parquet reader before applying any filter or order.
        filename = source.as_posix().replace("'", "''")
        db.execute(f"""CREATE TEMP VIEW src AS
            SELECT file_row_number+1 AS rid,* EXCLUDE(file_row_number)
            FROM read_parquet('{filename}', file_row_number=true)""")
        yield db
