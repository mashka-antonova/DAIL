"""Two explicit transformations over stable row positions and technical column IDs."""

from pathlib import Path
from typing import Annotated, Literal

import duckdb
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
from pydantic import BaseModel, ConfigDict, Field

from .import_csv import BATCH_ROWS, Problem

# The exact Unicode characters removed by Python str.strip(), including
# non-breaking spaces and the four ASCII record separators.
WHITESPACE = "".join(chr(i) for i in range(0x3100) if chr(i).isspace())
ALGORITHM = "DAIL preparation 1.0"
Column = Annotated[str, Field(pattern=r"^c(0|[1-9][0-9]{0,2})$")]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Trim(Strict):
    kind: Literal["trim_text"]
    columnId: Column


class Rename(Strict):
    kind: Literal["rename_column"]
    columnId: Column
    newName: str = Field(max_length=1000)


class Preview(Strict):
    actions: list[Annotated[Trim | Rename, Field(discriminator="kind")]] = Field(
        min_length=1, max_length=400
    )
    epoch: int | None = Field(default=None, ge=0)
    sourceRunId: str | None = Field(default=None, max_length=64)


def plan(columns, actions):
    """Apply renames simultaneously so swapping two distinct labels is well-defined."""
    names = columns.copy()
    to_trim = set()
    seen = set()
    for step in actions:
        i = int(step.columnId[1:])
        if i >= len(names) or (i, step.kind) in seen:
            raise Problem("invalid")
        seen.add((i, step.kind))
        if isinstance(step, Trim):
            to_trim.add(i)
        else:
            if not step.newName.strip():
                raise Problem("empty_header", column=i + 1)
            if "\x00" in step.newName:
                raise Problem("binary", column=i + 1)
            names[i] = step.newName
    for i, name in enumerate(names):
        if name in names[:i]:
            raise Problem("duplicate_header", column=i + 1)
    return names, sorted(to_trim)


def transform(source: Path, target: Path, fields: list[int]):
    with (
        pq.ParquetFile(source) as file,
        pq.ParquetWriter(
            target, file.schema_arrow, compression="snappy", write_statistics=False
        ) as writer,
    ):
        for batch in file.iter_batches(batch_size=BATCH_ROWS, use_threads=False):
            arrays = batch.columns
            for i in fields:
                arrays[i] = pc.utf8_trim(arrays[i], WHITESPACE)
            writer.write_batch(pa.RecordBatch.from_arrays(arrays, schema=batch.schema))


def merges(source: Path, details):
    """Count losing a spelling separately from the number of combined categories."""
    if not any(d["changedCells"] for d in details):
        return
    with duckdb.connect(
        config={
            "threads": 2,
            "memory_limit": "384MB",
            "autoinstall_known_extensions": False,
            "autoload_known_extensions": False,
        }
    ) as db:
        for field in details:
            if not field["changedCells"]:
                continue
            # columnId is generated from a validated integer index.
            ref = field["columnId"]
            k, n = db.execute(
                f"""select count(*), coalesce(sum(spellings-1),0)
                from (select count(distinct {ref}) spellings from read_parquet(?)
                      group by trim({ref},?) having count(distinct {ref})>1)""",
                [str(source), WHITESPACE],
            ).fetchone()
            field.update(mergedGroups=k, mergedValues=n)


def difference(source, target, before, after, offset=0, limit=50, fields=None):
    """Compare equal-order snapshots in bounded batches. Page by cell, not by record."""
    headers = [
        {"columnId": f"c{i}", "before": a, "after": b}
        for i, (a, b) in enumerate(zip(before, after, strict=True))
        if a != b
    ]
    indexes = list(range(len(before))) if fields is None else fields
    stats = [
        {
            "columnId": f"c{i}",
            "name": before[i],
            "changedCells": 0,
            "newEmpty": 0,
            "mergedValues": 0,
            "mergedGroups": 0,
        }
        for i in indexes
    ]
    cells = rows = base = 0
    changes = []
    if indexes and source != target:
        columns = [f"c{i}" for i in indexes]
        with pq.ParquetFile(source) as left, pq.ParquetFile(target) as right:
            if left.metadata.num_rows != right.metadata.num_rows:
                raise Problem("storage", 503)
            opts = {"batch_size": BATCH_ROWS, "columns": columns, "use_threads": False}
            for a, b in zip(left.iter_batches(**opts), right.iter_batches(**opts), strict=True):
                masks = []
                start = cells
                any_change = None
                for j, detail in enumerate(stats):
                    if a.column(j).equals(b.column(j)):
                        continue
                    mask = pc.not_equal(a.column(j), b.column(j))
                    n = pc.sum(mask).as_py()
                    detail["changedCells"] += n
                    detail["newEmpty"] += pc.sum(pc.and_(mask, pc.equal(b.column(j), ""))).as_py()
                    cells += n
                    masks.append((j, mask))
                    any_change = mask if any_change is None else pc.or_(any_change, mask)
                if any_change is not None:
                    rows += pc.sum(any_change).as_py()
                    if cells > offset and len(changes) < limit:
                        skip = max(0, offset - start)
                        # Avoid constructing Python objects for every changed cell.
                        # Binary search by prefix counts for wide pages far into a batch.
                        left_row, right_row = 0, len(a)
                        while skip and right_row - left_row > 1:
                            middle = (left_row + right_row) // 2
                            upto = sum(pc.sum(mask.slice(0, middle)).as_py() for _, mask in masks)
                            if upto <= skip:
                                left_row = middle
                            else:
                                right_row = middle
                        if left_row:
                            skip -= sum(
                                pc.sum(mask.slice(0, left_row)).as_py() for _, mask in masks
                            )
                        for pos in pc.indices_nonzero(any_change.slice(left_row)):
                            row = left_row + pos.as_py()
                            for j, mask in masks:
                                if not mask[row].as_py():
                                    continue
                                if skip:
                                    skip -= 1
                                    continue
                                changes.append(
                                    {
                                        "record": base + row + 1,
                                        "columnId": columns[j],
                                        "before": a.column(j)[row].as_py(),
                                        "after": b.column(j)[row].as_py(),
                                    }
                                )
                                if len(changes) == limit:
                                    break
                            if len(changes) == limit:
                                break
                base += len(a)
    return {
        "headers": headers,
        "changedHeaders": len(headers),
        "changedRows": rows,
        "changedCells": cells,
        "newEmpty": sum(s["newEmpty"] for s in stats),
        "columns": stats,
        "total": cells,
        "offset": offset,
        "changes": changes,
    }
