"""Explicit transformations over stable row positions and technical column IDs."""

from bisect import bisect_left, bisect_right
from pathlib import Path
from typing import Annotated, Literal

import duckdb
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
from pydantic import BaseModel, ConfigDict, Field

from .audit_engine import database
from .import_csv import BATCH_ROWS, Problem
from .profile_formats import WHITESPACE

ALGORITHM = "DAIL preparation 1.1"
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


class Normalize(Strict):
    kind: Literal["normalize_missing"]
    columnId: Column
    scope: Literal["blank", "audit"]


class Fill(Strict):
    kind: Literal["fill_missing"]
    columnId: Column
    scope: Literal["empty", "blank", "audit"]
    value: str = Field(min_length=1, max_length=120)


class Preview(Strict):
    actions: list[Annotated[Trim | Rename | Normalize | Fill, Field(discriminator="kind")]] = Field(
        min_length=1, max_length=600
    )
    epoch: int | None = Field(default=None, ge=0)
    sourceRunId: str | None = Field(default=None, max_length=64)


def plan(columns, actions):
    """Apply renames simultaneously so swapping two distinct labels is well-defined."""
    names = columns.copy()
    to_trim = set()
    replacements = {}
    seen = set()
    for step in actions:
        i = int(step.columnId[1:])
        if i >= len(names) or (i, step.kind) in seen:
            raise Problem("invalid")
        seen.add((i, step.kind))
        if isinstance(step, Trim):
            to_trim.add(i)
        elif isinstance(step, (Normalize, Fill)):
            # One replacement per field. Deciding missingness on the original
            # snapshot makes a combined plan independent of the action order.
            if i in replacements:
                raise Problem("invalid")
            if isinstance(step, Fill) and (not step.value.strip() or "\x00" in step.value):
                raise Problem("invalid")
            replacements[i] = step
        else:
            if not step.newName.strip():
                raise Problem("empty_header", column=i + 1)
            if "\x00" in step.newName:
                raise Problem("binary", column=i + 1)
            names[i] = step.newName
    for i, name in enumerate(names):
        if name in names[:i]:
            raise Problem("duplicate_header", column=i + 1)
    return names, to_trim, replacements


def audit_masks(source, path, replacements):
    fields = [i for i, step in replacements.items() if step.scope == "audit"]
    if not fields:
        return {}
    if path is None:
        raise Problem("invalid")
    # Read the selected run's immutable, per-cell decisions. No reinterpretation
    # of service codes, zero, case sensitivity or per-field policy here.
    masks = {}
    with database(path, source, reading=True) as db:
        for start in range(0, len(fields), 24):
            part = fields[start : start + 24]
            terms = ",".join(f"substr(mask,{i + 1},1)='1'" for i in part)
            table = db.sql(f"SELECT {terms} FROM pattern_rows ORDER BY rid").to_arrow_table()
            for i, col in zip(part, table.columns, strict=True):
                masks[i] = col.combine_chunks()
    return masks


def transform(source: Path, target: Path, fields, replacements, audit_path):
    masks = audit_masks(source, audit_path, replacements)
    counts = {i: {"selectedMissing": 0, "replacedMissing": 0} for i in replacements}
    with (
        pq.ParquetFile(source) as file,
        pq.ParquetWriter(
            target, file.schema_arrow, compression="snappy", write_statistics=False
        ) as writer,
    ):
        if any(len(mask) != file.metadata.num_rows for mask in masks.values()):
            raise Problem("storage", 503)
        offset = 0
        for batch in file.iter_batches(batch_size=BATCH_ROWS, use_threads=False):
            arrays = batch.columns
            for i in fields:
                arrays[i] = pc.utf8_trim(arrays[i], WHITESPACE)
            for i, step in replacements.items():
                raw = batch.column(i)
                if step.scope == "audit":
                    mask = masks[i].slice(offset, len(batch))
                elif step.scope == "empty":
                    mask = pc.equal(raw, "")
                else:
                    mask = pc.equal(pc.utf8_trim(raw, WHITESPACE), "")
                value = step.value if isinstance(step, Fill) else ""
                counts[i]["selectedMissing"] += pc.sum(mask).as_py()
                counts[i]["replacedMissing"] += pc.sum(pc.and_(mask, pc.not_equal(raw, value))).as_py()
                arrays[i] = pc.if_else(mask, value, arrays[i])
            writer.write_batch(pa.RecordBatch.from_arrays(arrays, schema=batch.schema))
            offset += len(batch)
    return counts


def merges(source: Path, target: Path, details):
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
            # Group by actual output so counts also apply to combined plans.
            k, n = db.execute(
                f"""select count(*), coalesce(sum(spellings-1),0)
                from (select count(distinct a.{ref}) spellings
                      from read_parquet(?, file_row_number=true) a
                      join read_parquet(?, file_row_number=true) b using(file_row_number)
                      group by b.{ref} having count(distinct a.{ref})>1)""",
                [str(source), str(target)],
            ).fetchone()
            field.update(mergedGroups=k, mergedValues=n)


def _batches(file, columns, blocks):
    if blocks is None:
        yield from file.iter_batches(batch_size=BATCH_ROWS, columns=columns, use_threads=False)
        return
    # CSV imports may flush early for wide cells. Resolve record ranges separately
    # for each snapshot, since the Parquet row groups need not line up.
    boundaries = [0]
    for i in range(file.num_row_groups):
        boundaries.append(boundaries[-1] + file.metadata.row_group(i).num_rows)
    for start, size, _, _ in blocks:
        first = bisect_right(boundaries, start) - 1
        stop = bisect_left(boundaries, start + size)
        table = file.read_row_groups(list(range(first, stop)), columns=columns, use_threads=False)
        yield table.slice(start - boundaries[first], size).combine_chunks().to_batches()[0]


def difference(
    source, target, before, after, offset=0, limit=50, fields=None, *, page_only=False, blocks=None
):
    """Compare equal-order snapshots in batches. Build or reuse a preview's cell index."""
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
            selected = None
            if page_only and blocks is not None:
                selected = [b for b in blocks if b[2] < offset + limit and b[3] > offset]
            pairs = zip(
                _batches(left, columns, selected), _batches(right, columns, selected), strict=True
            )
            for block_id, (a, b) in enumerate(pairs):
                if selected is not None:
                    base, _, cells, _ = selected[block_id]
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
                    if not page_only and blocks is not None:
                        # Row start, row count and half-open interval of changed cells.
                        blocks.append([base, len(a), start, cells])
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
                if page_only and len(changes) == limit:
                    break
    if page_only:
        return changes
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
