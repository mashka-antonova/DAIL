"""Version scoped quality operations shared by the UI and future local tools."""

from typing import Literal

from fastapi import APIRouter, Depends, Query

from server.quality.evidence import frequency, groups, view_rows
from server.quality.plan import Mode, Resolution, Submission, Verdict, View


def router(audits):
    routes = APIRouter(
        prefix="/api/v1/projects/{project_id}/datasets/{dataset_id}/versions/{version_id}/audits"
    )

    def dataset(project_id: str, dataset_id: str, version_id: int):
        return audits.catalog.dataset(project_id, dataset_id, version_id)

    source = Depends(dataset)

    @routes.get("")
    def history(data=source):
        return audits.history(data)

    @routes.post("/plan")
    def save(body: Submission, data=source):
        return audits.submit(data, body, False)

    @routes.post("", status_code=202)
    def start(body: Submission, data=source):
        return audits.submit(data, body, True)

    @routes.get("/{key}")
    def detail(key: str, data=source):
        return audits.get(data, key)

    @routes.post("/{key}/cancel")
    def cancel(key: str, data=source):
        return audits.cancel(data, key)

    @routes.post("/{key}/findings/{fid}/decisions")
    def review(key: str, fid: str, body: Verdict, data=source):
        return audits.decide(data, key, fid, body)

    @routes.post("/{key}/recheck/{fid}/decisions")
    def resolve(key: str, fid: str, body: Resolution, data=source):
        return audits.resolve(data, key, fid, body)

    @routes.post("/{key}/rows")
    def rows(key: str, body: View, data=source):
        run, connection = audits.open(data, key)
        with connection as db:
            return view_rows(db, run, body)

    @routes.get("/{key}/frequency")
    def frequencies(
        key: str,
        column: int,
        q: str = Query("", max_length=1000),
        sort: Literal["count", "value"] = "count",
        desc: bool = True,
        offset: int = Query(0, ge=0, le=1_000_000),
        limit: int = Query(20, ge=1, le=50),
        data=source,
    ):
        run, connection = audits.open(data, key)
        with connection as db:
            return frequency(db, run, column, q, sort, desc, offset, limit)

    @routes.get("/{key}/groups")
    def matches(
        key: str,
        mode: Mode,
        offset: int = Query(0, ge=0, le=1_000_000),
        limit: int = Query(20, ge=1, le=50),
        extra: bool = False,
        data=source,
    ):
        run, connection = audits.open(data, key)
        with connection as db:
            return groups(db, run, mode, offset, limit, extra)

    @routes.post("/{key}/report")
    def report(key: str, body: dict, data=source):
        from server.reports import render

        run, connection = audits.open(data, key)
        with connection as db:
            return {"text": render(db, run, body)}

    return routes
