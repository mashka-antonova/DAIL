"""Project, table and CSV routes. Both import entry points share a queue."""

from fastapi import APIRouter, Query, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field

from server.core.errors import Problem
from server.projects.catalog import Catalog
from server.projects.import_csv import PAGE_SIZE, Limits, read_page
from server.projects.uploads import Uploads


class NewProject(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)


class Confirmation(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    projectId: str | None = None
    name: str = Field(default="", max_length=120)
    description: str = Field(default="", max_length=2000)
    oneColumn: bool = False


def router(catalog: Catalog, limits: Limits) -> APIRouter:
    routes = APIRouter(prefix="/api/v1")
    uploads = Uploads(catalog, limits)

    @routes.get("/projects")
    def projects():
        return catalog.list_projects()

    @routes.post("/projects", status_code=201)
    def create(body: NewProject):
        return {"projectId": catalog.create(body.name, body.description)}

    @routes.get("/projects/{project_id}")
    def overview(project_id: str):
        return catalog.project(project_id)

    @routes.get("/projects/{project_id}/events")
    def history(
        project_id: str,
        dataset_id: str | None = None,
        actor: str | None = None,
        offset: int = Query(0, ge=0),
        limit: int = Query(PAGE_SIZE, ge=1, le=PAGE_SIZE),
    ):
        return catalog.events(project_id, dataset_id, actor, offset, limit)

    @routes.post("/imports")
    async def file_first(request: Request):
        return await uploads.preview(request)

    @routes.post("/projects/{project_id}/imports")
    async def project_first(project_id: str, request: Request):
        return await uploads.preview(request, project_id)

    @routes.delete("/imports/{token}")
    def cancel(token: str):
        catalog.discard(token)
        return {"cancelled": True}

    @routes.post("/imports/{token}/confirm")
    def confirm_new(token: str, body: Confirmation):
        return catalog.confirm(
            token, None, body.projectId, body.name, body.description, body.oneColumn
        )

    @routes.post("/projects/{project_id}/imports/{token}/confirm")
    def confirm_existing(project_id: str, token: str, body: Confirmation):
        return catalog.confirm(
            token,
            project_id,
            body.projectId or project_id,
            body.name,
            body.description,
            body.oneColumn,
        )

    @routes.get("/projects/{project_id}/datasets/{dataset_id}/versions/{version_id}/rows")
    def records(
        project_id: str,
        dataset_id: str,
        version_id: int,
        offset: int = Query(0, ge=0),
        limit: int = Query(PAGE_SIZE, ge=1, le=PAGE_SIZE),
    ):
        data = catalog.dataset(project_id, dataset_id, version_id)
        path = catalog.snapshot(data)
        page = read_page(path, offset, limit)
        return {
            "columns": data["columns"],
            "schema": data["schema"],
            "total": data["rows"],
            "version": data["version"],
            "offset": offset,
            "rows": page,
            "datasetId": dataset_id,
        }

    @routes.get("/projects/{project_id}/datasets/{dataset_id}/original")
    def original(project_id: str, dataset_id: str, version_id: int = 1):
        data = catalog.dataset(project_id, dataset_id, version_id)
        source = data["sourceVersionId"]
        path = catalog.tables / data["id"] / ("original.csv" if source == 1 else f"v{source}.csv")
        if not path.is_file():
            raise Problem("storage", 503)
        return FileResponse(path, filename=data["fileName"], media_type="application/octet-stream")

    return routes
