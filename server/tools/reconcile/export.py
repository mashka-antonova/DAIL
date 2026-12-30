"""Build the file before sending HTTP headers, using bounded memory."""

import csv
from tempfile import SpooledTemporaryFile


def _safe_key(key):
    # A key may come from an untrusted source. Keep cell-like formulas as text.
    if key.lstrip().startswith(("=", "+", "-", "@")) or key.startswith(("\t", "\r", "\n")):
        return "'" + key
    return key


def export_file(db, pair):
    query = db.execute("""
        SELECT reason, k1, k2, nl, nr, a, b, delta, invalid, anchor
        FROM groups_by_key WHERE reason <> 'same'
    """)
    file = SpooledTemporaryFile(max_size=1024 * 1024, mode="w+", encoding="utf-8-sig", newline="")
    try:
        writer = csv.writer(file, delimiter=";")
        keys = ["key_1", "key_2"][: len(pair.left.keys)]
        writer.writerow(
            [
                "reason",
                *keys,
                "left_rows",
                "right_rows",
                f"left_known_sum_v{pair.left.versionId}",
                f"right_known_sum_v{pair.right.versionId}",
                "known_difference",
                "invalid_amounts",
                "example_side",
                "example_row",
            ]
        )
        while rows := query.fetchmany(1024):
            for reason, k1, k2, nl, nr, a, b, delta, invalid, ref in rows:
                labels = [_safe_key(k) for k in (k1, k2)[: len(keys)]]
                writer.writerow(
                    [
                        reason,
                        *labels,
                        nl,
                        nr,
                        format(a, "f"),
                        format(b, "f"),
                        format(delta, "f"),
                        invalid,
                        1 if ref > 0 else 2,
                        abs(ref),
                    ]
                )
        file.seek(0)
        return file
    except BaseException:
        file.close()
        raise


def chunks(file):
    with file:
        yield b"\xef\xbb\xbf"
        while text := file.read(65536):
            yield text.encode("utf-8")
