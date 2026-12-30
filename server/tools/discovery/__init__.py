"""Local project discovery endpoint. No writes or assistant calls."""

from threading import Lock

from fastapi import APIRouter
from pydantic import Field

from server.core.contracts import Strict
from server.core.errors import Problem
from server.projects.metadata import require_current
from server.tools.discovery.scan import scan

MAX_FINDINGS = 12


class Scope(Strict):
    datasetId: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")


def discover(catalog, project_id: str, scope: Scope):
    datasets = (
        [catalog.dataset(project_id, scope.datasetId)]
        if scope.datasetId
        else catalog.project(project_id)["datasets"]
    )
    coverage, ranked = [], []
    for data in datasets:
        source, findings = scan(catalog, data)
        coverage.append(source)
        ranked.extend(findings)
        ranked.sort(key=lambda f: -f["priority"])
        del ranked[MAX_FINDINGS:]

    with catalog.connection() as db:
        db.execute("BEGIN")
        for data in datasets:
            require_current(db, data, data["epoch"])
        if not scope.datasetId:
            count = db.execute(
                "SELECT count(*) FROM datasets WHERE projectId=?", (project_id,)
            ).fetchone()[0]
            if count != len(datasets):
                raise Problem("version_changed", 409)
    return {"sources": coverage, "findings": ranked}


def router(catalog):
    routes = APIRouter(prefix="/api/v1/projects/{project_id}/tools/discovery")
    running = Lock()

    @routes.post("")
    def start(project_id: str, body: Scope):
        if not running.acquire(blocking=False):
            raise Problem("analysis_busy", 409)
        try:
            return discover(catalog, project_id, body)
        finally:
            running.release()

    return routes
