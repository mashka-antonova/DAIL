"""Local, immutable table versions. No transformations ever write the source snapshot."""

import hashlib
import json
import re
import sqlite3
import time
from contextlib import contextmanager, suppress
from datetime import UTC, datetime, timedelta

import duckdb
import pyarrow as pa

from server.core.errors import Problem
from server.core.identifiers import new_id, timestamp
from server.core.privacy import private
from server.preparation.refresh import match_columns, recover_refresh, snapshot, source_metadata
from server.preparation.transforms import ALGORITHM, difference, merges, plan, transform
from server.projects.import_csv import digest
from server.projects.metadata import require_current


def event(db, data, kind, start, output=None, detail=None, outcome="ok"):
    db.execute(
        """insert into events(projectId,datasetId,kind,time,durationMs,
               inputVersion,outputVersion,outcome,detail) values(?,?,?,?,?,?,?,?,?)""",
        (
            data["projectId"],
            data["id"],
            kind,
            timestamp(),
            round(1000 * (time.monotonic() - start)),
            data["versionId"],
            output,
            outcome,
            detail,
        ),
    )


def input_run(db, data, requested):
    row = db.execute(
        """select id from quality_runs where dataset=? and versionId=? and state='done'
        and (? is null or id=?) order by time desc limit 1""",
        (data["id"], data["versionId"], requested, requested),
    ).fetchone()
    if requested is not None and not row:
        raise Problem("not_found", 404)
    return row[0] if row else None


def summary(data):
    return {k: data[k] for k in ("versionId", "version", "parentId", "sourceRunId")}


class Versions:
    def __init__(self, catalog):
        self.catalog = catalog
        self.cache = catalog.path.parent / "previews"
        self.cache.mkdir(exist_ok=True)
        self.cleanup(startup=True)

    def file(self, key):
        return self.cache / (key + ".parquet")

    def cleanup(self, startup=False):
        # Recover files left between the final rename and a failed SQLite commit.
        # Only application-generated version names in registered folders are eligible.
        with self.catalog.lock, self.catalog.connection() as db:
            db.execute("begin immediate")
            if startup:
                recover_refresh(self.catalog, db)
                for (dataset,) in db.execute("select id from datasets"):
                    if not re.fullmatch("[a-f0-9]{32}", dataset):
                        continue
                    folder = self.catalog.tables / dataset
                    if folder.is_symlink() or folder.is_junction() or not folder.is_dir():
                        continue
                    last = db.execute(
                        "select coalesce(max(versionId),1) from table_versions where dataset=?",
                        (dataset,),
                    ).fetchone()[0]
                    orphan = folder / f"v{last + 1}.parquet"
                    if orphan.is_file() and not orphan.is_symlink():
                        # Require a matching prepared snapshot before removing any file.
                        sha = digest(orphan)
                        pending = db.execute(
                            """select id from version_previews where dataset=? and
                            state='ready' and json_extract(info,'$.snapshotSha256')=?""",
                            (dataset, sha),
                        )
                        for (key,) in pending:
                            if not self.file(key).exists():
                                orphan.rename(self.file(key))
                                break
            db.execute(
                "update version_previews set state='expired' where state='ready' and expiresAt<=?",
                (timestamp(),),
            )
            for (key,) in db.execute(
                "select id from version_previews where state in ('expired','cancelled','stale')"
            ):
                with suppress(OSError):
                    self.file(key).unlink(missing_ok=True)
            db.execute(
                "delete from version_previews where state!='applied' and expiresAt<?",
                ((datetime.now(UTC) - timedelta(days=1)).isoformat(),),
            )
            if startup:
                for path in self.cache.glob("*.parquet"):
                    if (
                        re.fullmatch("[a-f0-9]{32}", path.stem)
                        and not path.is_symlink()
                        and not db.execute(
                            "select 1 from version_previews where id=?", (path.stem,)
                        ).fetchone()
                    ):
                        with suppress(OSError):
                            path.unlink()

    @contextmanager
    def track(self, data, operation):
        # Log safe event types only. Do not copy cells, labels or keys into the journal.
        start = time.monotonic()
        try:
            yield start
        except (Problem, OSError, sqlite3.Error, pa.ArrowException, duckdb.Error) as exc:
            code = exc.code if isinstance(exc, Problem) else "storage"
            with suppress(sqlite3.Error), self.catalog.connection() as db:
                event(db, data, "error", start, detail=operation, outcome=code)
            if isinstance(exc, Problem):
                raise
            raise Problem(code, 503) from exc

    def list(self, project, dataset):
        original = self.catalog.dataset(project, dataset, 1)
        with self.catalog.connection() as db:
            db.execute("begin")
            current, epoch = db.execute(
                "select activeVersionId,epoch from datasets where id=?", (dataset,)
            ).fetchone()
            entries = []
            for row in db.execute(
                "select * from table_versions where dataset=? order by versionId desc", (dataset,)
            ):
                info = json.loads(row["info"])
                source = info.get("source", original)
                entries.append(
                    {
                        "versionId": row["versionId"],
                        "version": f"V{row['versionId']}",
                        "parentId": row["parentId"],
                        "createdAt": row["createdAt"],
                        "operation": info.get("operation", "prepare"),
                        **{
                            k: source[k]
                            for k in ("rows", "fileName", "delimiter", "sourceVersionId")
                        },
                        **{
                            k: info[k]
                            for k in (
                                "columns",
                                "actions",
                                "algorithm",
                                "changedHeaders",
                                "changedCells",
                                "changedRows",
                                "sourceRunId",
                                "snapshotSha256",
                            )
                        },
                    }
                )
        entries.append(
            {
                **summary(original),
                "operation": "import",
                "sourceVersionId": 1,
                "fileName": original["fileName"],
                "delimiter": original["delimiter"],
                "rows": original["rows"],
                "createdAt": original["createdAt"],
                "columns": original["columns"],
                "actions": [],
                "algorithm": "import_csv",
                "snapshotSha256": original["snapshotSha256"],
            }
        )
        return {"activeVersionId": current, "epoch": epoch, "versions": entries}

    def refresh(self, data, body, *, check_only):
        catalog = self.catalog
        token = body.token
        if not check_only and not body.confirm:
            raise Problem("invalid")
        with catalog.lock:
            with catalog.connection() as db:
                # Retry after a lost response must not create another version,
                # or activate a version after a subsequent switch.
                prior = db.execute(
                    """SELECT outputVersion FROM version_previews WHERE id=? AND dataset=?
                    AND versionId=? AND epoch=? AND state='applied' AND receipt='refresh'""",
                    (token, data["id"], data["versionId"], body.epoch),
                ).fetchone()
                if prior and not check_only:
                    return summary(catalog.dataset(data["projectId"], data["id"], prior[0]))
                require_current(db, data, body.epoch)
            draft = catalog.pending.get(token)
            if (
                not draft
                or draft.project_id != data["projectId"]
                or draft.expires <= time.monotonic()
            ):
                raise Problem("expired", 409)
            original = catalog.dataset(data["projectId"], data["id"], 1)
            check, names = match_columns(
                data["columns"], original["columns"], draft.meta["columns"]
            )
            if check_only:
                return check
            if not check["compatible"]:
                raise Problem("refresh_columns")
            if draft.meta["singleColumn"] and not body.oneColumn:
                raise Problem("one_column")
            with (
                self.track(data, "refresh") as start,
                snapshot(draft, names, self.file(token)) as (path, sha),
            ):
                result = self._publish_refresh(data, draft, token, path, sha, start)
            with suppress(OSError):
                catalog.discard(token)
            return result

    def _publish_refresh(self, data, draft, token, path, sha, start):
        catalog = self.catalog
        meta = draft.meta
        with catalog.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            require_current(db, data, data["epoch"])
            version = db.execute(
                "SELECT coalesce(max(versionId),1)+1 FROM table_versions WHERE dataset=?",
                (data["id"],),
            ).fetchone()[0]
            folder = catalog.tables / data["id"]
            files = [
                (draft.folder / "original.csv", folder / f"v{version}.csv"),
                (path, folder / f"v{version}.parquet"),
            ]
            if any(dest.exists() or dest.is_symlink() for _, dest in files):
                raise Problem("storage", 503)
            # Keep the hashes before moving either file. Recovery can distinguish
            # an interrupted refresh from any unrelated file after a crash.
            db.execute(
                """INSERT INTO version_previews(id,dataset,versionId,epoch,state,expiresAt,info,outputVersion)
                   VALUES (?,?,?,?,'refreshing',?,?,?)""",
                (
                    token,
                    data["id"],
                    data["versionId"],
                    data["epoch"],
                    timestamp(),
                    json.dumps({"csv": meta["sha256"], "parquet": sha}),
                    version,
                ),
            )
        info = {
            "operation": "refresh",
            "algorithm": "refresh_csv",
            "actions": [],
            "source": source_metadata(dict(meta, sourceVersionId=version, fileName=meta["name"])),
            "columns": data["columns"],
            "sensitiveColumns": data["sensitiveColumns"],
            "snapshotSha256": sha,
            "sourceRunId": None,
            # Across uploads, record N does not necessarily mean the same thing.
            "changedHeaders": None,
            "changedCells": None,
            "changedRows": None,
        }
        moved = []
        try:
            with catalog.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                require_current(db, data, data["epoch"])
                db.execute(
                    "INSERT INTO table_versions VALUES(?,?,?,?,?)",
                    (
                        data["id"],
                        version,
                        data["versionId"],
                        timestamp(),
                        json.dumps(info, ensure_ascii=False),
                    ),
                )
                for src, dest in files:
                    src.rename(dest)
                    moved.append((src, dest))
                db.execute(
                    """UPDATE version_previews SET state='applied',receipt='refresh',info='{}'
                       WHERE id=?""",
                    (token,),
                )
                self.switch(db, data, version)
                event(db, data, "refresh", start, output=version)
        except Exception:
            for src, dest in reversed(moved):
                dest.rename(src)
            with catalog.connection() as db:
                db.execute(
                    "DELETE FROM version_previews WHERE id=? AND state='refreshing'", (token,)
                )
            raise
        return summary(catalog.dataset(data["projectId"], data["id"], version))

    def preview(self, data, request):
        with self.track(data, "preview") as start:
            with self.catalog.connection() as db:
                require_current(db, data, request.epoch)
                run = input_run(db, data, request.sourceRunId)
                event(
                    db,
                    data,
                    "propose",
                    start,
                    detail=",".join(sorted({a.kind for a in request.actions})),
                )
            original = data["columns"]
            names, trims, replacements = plan(original, request.actions)
            fields = sorted(trims.union(replacements))
            source = self.catalog.snapshot(data)
            if digest(source) != data["snapshotSha256"]:
                raise Problem("storage", 503)
            key = new_id()
            target = self.file(key)
            keep = False
            try:
                # Only an explicitly selected and validated completed audit can
                # authorize use of its missing-value rules.
                audit = (
                    self.catalog.path.parent / "audits" / f"{run}.duckdb"
                    if request.sourceRunId
                    else None
                )
                counts = transform(source, target, trims, replacements, audit)
                blocks = []
                diff = difference(source, target, original, names, fields=fields, blocks=blocks)
                for column, i in zip(diff["columns"], fields, strict=True):
                    if i in counts:
                        column.update(counts[i], missingAction=replacements[i].kind)
                merges(source, target, diff["columns"])
                for k in ("mergedGroups", "mergedValues"):
                    diff[k] = sum(column[k] for column in diff["columns"])
                expires = (datetime.now(UTC) + timedelta(minutes=30)).isoformat(
                    timespec="microseconds"
                )
                diff.update(id=key, expiresAt=expires)
                info = {
                    "source": source_metadata(data),
                    "changeBlocks": blocks,
                    "summary": {k: v for k, v in diff.items() if k != "changes"},
                    "snapshotSha256": digest(target),
                    "columns": names,
                    "sourceRunId": run,
                    "actions": [step.model_dump() for step in request.actions],
                    "algorithm": ALGORITHM,
                    "sensitiveColumns": sorted(
                        set(data["sensitiveColumns"])
                        | {i for i, name in enumerate(names) if private(name)}
                    ),
                }
                effect = bool(diff["changedCells"] or diff["changedHeaders"])
                with self.catalog.connection() as db:
                    db.execute("begin immediate")
                    require_current(db, data, request.epoch)
                    db.execute(
                        """insert into version_previews(id,dataset,versionId,epoch,state,expiresAt,info)
                               values(?,?,?,?,?,?,?)""",
                        (
                            key,
                            data["id"],
                            data["versionId"],
                            data["epoch"],
                            "ready" if effect else "empty",
                            expires,
                            json.dumps(info, ensure_ascii=False),
                        ),
                    )
                    event(
                        db,
                        data,
                        "preview",
                        start,
                        detail=",".join(sorted({a.kind for a in request.actions})),
                        outcome="ok" if effect else "no_changes",
                    )
                keep = effect
                return diff
            finally:
                if not keep:
                    target.unlink(missing_ok=True)

    @staticmethod
    def lookup(db, data, key):
        p = db.execute(
            "select * from version_previews where dataset=? and versionId=? and id=?",
            (data["id"], data["versionId"], key),
        ).fetchone()
        if p is None:
            raise Problem("not_found", 404)
        return p

    @staticmethod
    def ready(db, data, p):
        if p["state"] == "empty":
            raise Problem("no_changes", 409)
        if p["state"] == "expired" or p["expiresAt"] <= timestamp():
            raise Problem("preview_expired", 409)
        if p["state"] != "ready":
            raise Problem("preview_stale", 409)
        require_current(db, data, p["epoch"], "preview_stale")

    def page(self, data, key, offset, limit):
        with self.catalog.lock, self.catalog.connection() as db:
            p = self.lookup(db, data, key)
            self.ready(db, data, p)
            info = json.loads(p["info"])
            result = info["summary"]
            if offset >= result["total"]:
                return {**result, "offset": offset, "changes": []}
            indexes = [int(c["columnId"][1:]) for c in result["columns"] if c["changedCells"]]
            changes = difference(
                self.catalog.snapshot(data),
                self.file(key),
                data["columns"],
                info["columns"],
                offset,
                limit,
                indexes,
                page_only=True,
                blocks=info.get("changeBlocks"),
            )
            return {**result, "offset": offset, "changes": changes}

    def cancel(self, data, key, reject=False):
        start = time.monotonic()
        with self.catalog.lock:
            with self.catalog.connection() as db:
                db.execute("begin immediate")
                p = self.lookup(db, data, key)
                if p["state"] == "applied":
                    raise Problem("preview_stale", 409)
                if p["state"] in ("ready", "empty"):
                    db.execute("update version_previews set state='cancelled' where id=?", (key,))
                    event(db, data, "reject" if reject else "cancel", start)
            with suppress(OSError):
                self.file(key).unlink(missing_ok=True)
        return {"cancelled": True}

    @staticmethod
    def switch(db, data, target):
        db.execute(
            "update datasets set activeVersionId=?,epoch=epoch+1 where id=?", (target, data["id"])
        )
        db.execute("update projects set updatedAt=? where id=?", (timestamp(), data["projectId"]))
        db.execute(
            "update version_previews set state='stale' where dataset=? and state='ready'",
            (data["id"],),
        )

    def activate(self, target, epoch):
        data = self.catalog.dataset(target["projectId"], target["id"])
        with (
            self.track(data, "activate") as start,
            self.catalog.lock,
            self.catalog.connection() as db,
        ):
            db.execute("begin immediate")
            require_current(db, data, epoch)
            if target["versionId"] != data["versionId"]:
                if digest(self.catalog.snapshot(target)) != target["snapshotSha256"]:
                    raise Problem("storage", 503)
                self.switch(db, data, target["versionId"])
                event(
                    db,
                    data,
                    "rollback" if target["versionId"] < data["versionId"] else "activate",
                    start,
                    output=target["versionId"],
                )
            return summary(target)

    def apply(self, data, key, receipt):
        hashed = hashlib.sha256(receipt.encode()).hexdigest()
        with self.track(data, "apply") as start, self.catalog.lock:
            target = self.file(key)
            moved = False
            try:
                with self.catalog.connection() as db:
                    db.execute("begin immediate")
                    p = self.lookup(db, data, key)
                    if p["state"] == "applied":
                        if hashed != p["receipt"]:
                            raise Problem("preview_stale", 409)
                        version = p["outputVersion"]
                    else:
                        self.ready(db, data, p)
                        info = json.loads(p["info"])
                        if (
                            digest(target) != info["snapshotSha256"]
                            or digest(self.catalog.snapshot(data)) != data["snapshotSha256"]
                        ):
                            raise Problem("storage", 503)
                        version = db.execute(
                            "select coalesce(max(versionId),1)+1 from table_versions where dataset=?",
                            (data["id"],),
                        ).fetchone()[0]
                        dest = self.catalog.tables / data["id"] / f"v{version}.parquet"
                        if dest.exists():
                            raise Problem("storage", 503)
                        result = info.pop("summary")
                        info.pop("changeBlocks", None)
                        for k in ("changedRows", "changedCells", "changedHeaders"):
                            info[k] = result[k]
                        target.rename(dest)
                        moved = True
                        db.execute(
                            "insert into table_versions values(?,?,?,?,?)",
                            (
                                data["id"],
                                version,
                                data["versionId"],
                                timestamp(),
                                json.dumps(info, ensure_ascii=False),
                            ),
                        )
                        db.execute(
                            """update version_previews set state='applied', receipt=?,outputVersion=?,info='{}'
                                     where id=?""",
                            (hashed, version, key),
                        )
                        self.switch(db, data, version)
                        event(db, data, "apply", start, output=version)
            except Exception:
                if moved:
                    dest.rename(target)
                raise
            return summary(self.catalog.dataset(data["projectId"], data["id"], version))
