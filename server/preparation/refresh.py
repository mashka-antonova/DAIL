"""Full replacement CSVs retain the table's column identities, never row positions."""

import json
import re
from contextlib import contextmanager

import pyarrow.parquet as pq
from pydantic import Field

from server.core.contracts import Strict
from server.core.errors import Problem
from server.projects.import_csv import digest


class Check(Strict):
    token: str = Field(pattern=r"^[a-f0-9]{32}$")
    epoch: int = Field(ge=0)


class Refresh(Check):
    confirm: bool
    oneColumn: bool = False


def source_metadata(data):
    """Non-derived attributes to inherit through subsequent preparation steps."""
    keys = ("sourceVersionId", "fileName", "rows", "bytes", "encoding", "delimiter")
    # Early catalogs only recorded the Parquet checksum, not the CSV checksum.
    source = {k: data[k] for k in keys}
    if "sha256" in data:
        source["sha256"] = data["sha256"]
    return source


def match_columns(current, initial, incoming):
    # Headers in all three lists have already been checked for uniqueness.
    # A previous rename can exchange two labels. If both mappings fit but
    # disagree, avoid guessing. A V1 file can still be uploaded from V1.
    actual = set(incoming)
    matches = [names for names in (current, initial) if set(names) == actual]
    ambiguous = len(matches) == 2 and current != initial
    names = matches[0] if matches else current
    expected = set(names)
    result = {
        "compatible": bool(matches) and not ambiguous,
        "ambiguous": ambiguous,
        "originalHeaders": names != current,
        "reordered": incoming != names and bool(matches),
        "missing": [s for s in names if s not in actual],
        "extra": [s for s in incoming if s not in expected],
    }
    return result, names


@contextmanager
def snapshot(draft, names, target):
    """Reorder by exact header when needed, before assigning the canonical c0..cN IDs."""
    source = draft.folder / "v1.parquet"
    if (
        digest(source) != draft.meta["snapshotSha256"]
        or digest(draft.folder / "original.csv") != draft.meta["sha256"]
    ):
        raise Problem("storage", 503)
    if draft.meta["columns"] == names:
        yield source, draft.meta["snapshotSha256"]
        return
    position = {name: index for index, name in enumerate(draft.meta["columns"])}
    indices = [position[name] for name in names]
    if target.exists() or target.is_symlink():
        raise Problem("storage", 503)
    try:
        with (
            pq.ParquetFile(source) as file,
            pq.ParquetWriter(
                target, file.schema_arrow, compression="snappy", write_statistics=False
            ) as writer,
        ):
            # Keep the importer's size limits for long-text records too.
            for index in range(file.num_row_groups):
                group = file.read_row_group(index, use_threads=False)
                writer.write_table(group.select(indices).rename_columns(file.schema_arrow.names))
        yield target, digest(target)
    finally:
        target.unlink(missing_ok=True)


def recover_refresh(catalog, db):
    """If the process died between either file move and SQL commit, only discard
    the exact unpublished copies described by the durable upload receipt."""
    pending = db.execute(
        "SELECT id,dataset,outputVersion,info FROM version_previews WHERE state='refreshing'"
    ).fetchall()
    for token, dataset, version, raw in pending:
        if (
            not re.fullmatch("[a-f0-9]{32}", dataset)
            or not isinstance(version, int)
            or version < 2
            or db.execute(
                "SELECT 1 FROM table_versions WHERE dataset=? AND versionId=?", (dataset, version)
            ).fetchone()
        ):
            continue
        folder = catalog.tables / dataset
        if folder.is_symlink() or folder.is_junction():
            continue
        hashes = json.loads(raw)
        for suffix in ("parquet", "csv"):
            path = folder / f"v{version}.{suffix}"
            if path.is_file() and not path.is_symlink() and digest(path) == hashes[suffix]:
                path.unlink()
        db.execute("DELETE FROM version_previews WHERE id=?", (token,))
