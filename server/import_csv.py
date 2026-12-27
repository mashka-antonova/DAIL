"""Read the source as text and write immutable V1 in bounded row groups."""

import csv
import hashlib
from dataclasses import dataclass
from itertools import islice
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq

DELIMITERS = (",", ";", "\t")
CODECS = {"utf-8": "utf-8-sig", "windows-1251": "cp1251"}
PREVIEW_SIZE = 20
PAGE_SIZE = 50
BATCH_ROWS = 8192
BATCH_CHARS = 2_000_000


@dataclass(frozen=True)
class Limits:
    byte_count: int = 100 * 1024 * 1024
    records: int = 1_000_000
    columns: int = 200

    def public(self):
        return {"bytes": self.byte_count, "rows": self.records, "columns": self.columns}


DEFAULT_LIMITS = Limits()


class Problem(Exception):
    """Only these codes and numbers cross the API boundary, never cell contents."""

    def __init__(self, code: str, status: int = 422, **details):
        super().__init__(code)
        self.code = code
        self.status = status
        self.details = details


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def guess_delimiter(path: Path, codec: str) -> str:
    # Parse quoted headers, instead of counting commas within quoted strings.
    scores = {}
    for symbol in DELIMITERS:
        with path.open(encoding=codec, newline="") as stream:
            reader = csv.reader(stream, delimiter=symbol, strict=True)
            try:
                header = next(reader, [])
                width = len(header)
                if width < 2:
                    continue
                matches = 0
                scores[symbol] = (matches, width)
                for record in islice(reader, PREVIEW_SIZE):
                    if len(record) == width:
                        matches += 1
                scores[symbol] = (matches, width)
            except csv.Error:
                # The actual parse reports the malformed record with its number.
                continue
    return max(scores, key=scores.get) if scores else ","


def _write_batch(writer, schema, rows):
    columns = [pa.array(values, type=pa.string()) for values in zip(*rows)]
    writer.write_table(pa.Table.from_arrays(columns, schema=schema))
    rows.clear()


def make_snapshot(folder: Path, encoding: str, delimiter: str, limits: Limits) -> dict:
    if encoding not in CODECS or delimiter not in (*DELIMITERS, "auto"):
        raise Problem("format")
    source = folder / "original.csv"
    snapshot = folder / "v1.parquet"
    if source.stat().st_size > limits.byte_count:
        raise Problem("size_limit", 413, limit=limits.byte_count)
    codec = CODECS[encoding]
    csv.field_size_limit(limits.byte_count)
    count = 0
    header = None
    try:
        if delimiter == "auto":
            delimiter = guess_delimiter(source, codec)
        with source.open(encoding=codec, newline="") as stream:
            reader = csv.reader(
                stream,
                delimiter=delimiter,
                quotechar='"',
                doublequote=True,
                strict=True,
                skipinitialspace=False,
            )
            header = next(reader, None)
            if not header:
                raise Problem("empty")
            if len(header) > limits.columns:
                raise Problem("column_limit", limit=limits.columns)
            seen = set()
            for column, value in enumerate(header, 1):
                if not value.strip():
                    raise Problem("empty_header", column=column)
                if value in seen:
                    raise Problem("duplicate_header", column=column)
                if "\x00" in value:
                    raise Problem("binary")
                seen.add(value)
            # Technical column IDs are independent of the visible header.
            schema = pa.schema([(f"c{index}", pa.string()) for index in range(len(header))])
            sample = []
            batch = []
            chars = 0
            with pq.ParquetWriter(
                snapshot, schema, compression="snappy", write_statistics=False
            ) as writer:
                for record in reader:
                    count += 1
                    if count > limits.records:
                        raise Problem("row_limit", limit=limits.records)
                    if len(record) != len(header):
                        raise Problem("width", row=count, expected=len(header), actual=len(record))
                    if any("\x00" in cell for cell in record):
                        raise Problem("binary", row=count)
                    if count <= PREVIEW_SIZE:
                        sample.append(record)
                    batch.append(record)
                    chars += sum(map(len, record))
                    if len(batch) >= BATCH_ROWS or chars >= BATCH_CHARS:
                        _write_batch(writer, schema, batch)
                        chars = 0
                if batch:
                    _write_batch(writer, schema, batch)
    except UnicodeDecodeError as error:
        raise Problem("encoding") from error
    except csv.Error as error:
        raise Problem("quotes", row=count + 1 if header else 0) from error
    return {
        "columns": header,
        "rows": count,
        "encoding": encoding,
        "delimiter": delimiter,
        "quote": '"',
        "doubleQuote": True,
        "version": "V1",
        "algorithmVersion": 1,
        "bytes": source.stat().st_size,
        "snapshotSha256": digest(snapshot),
        "sample": sample,
        "singleColumn": len(header) == 1,
    }


def read_page(path: Path, offset: int, limit: int) -> list[list[str]]:
    """Skip row groups by metadata. Decode only groups intersecting this page."""
    rows = []
    with pq.ParquetFile(path) as file:
        for i in range(file.num_row_groups):
            size = file.metadata.row_group(i).num_rows
            if offset >= size:
                offset -= size
                continue
            table = file.read_row_group(i, use_threads=False).slice(offset, limit - len(rows))
            rows.extend(map(list, zip(*(col.to_pylist() for col in table.columns))))
            if len(rows) == limit:
                break
            offset = 0
    return rows
