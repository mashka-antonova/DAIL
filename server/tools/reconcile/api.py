"""Read-only local endpoints. Each request pins both snapshot numbers."""

from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask

from . import query
from .export import chunks, export_file
from .model import PAGE, Comparison, Pair, Records


def router(catalog):
    routes = APIRouter(prefix="/api/v1/projects/{project_id}/tools/reconcile")

    @routes.post("")
    def compare(project_id: str, body: Comparison):
        with query.session(catalog, project_id, body) as db:
            return {**query.summary(db), "rows": query.page(db, body), "pageSize": PAGE}

    @routes.post("/records")
    def sources(project_id: str, body: Records):
        with query.session(catalog, project_id, body, aggregate=False) as db:
            return {"rows": query.records(db, body), "pageSize": PAGE}

    @routes.post("/export")
    def export(project_id: str, body: Pair):
        with query.session(catalog, project_id, body) as db:
            output = export_file(db, body)
        return StreamingResponse(
            chunks(output),
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="reconciliation.csv"'},
            background=BackgroundTask(output.close),
        )

    return routes
