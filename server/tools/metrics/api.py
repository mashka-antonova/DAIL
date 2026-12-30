"""Calculate only on request, with one definition applied to both snapshots."""

from fastapi import APIRouter
from pydantic import Field

from server.core.contracts import Strict
from server.core.errors import Problem
from server.projects.metadata import require_current
from server.tools.calculation import MetricSpec, calculate, validate
from server.tools.metrics import store
from server.tools.metrics.changes import completeness


class Definition(Strict):
    datasetId: str
    epoch: int = Field(ge=0)
    name: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=600)
    unit: str = Field(default="", max_length=24)
    share: bool
    spec: MetricSpec
    revision: int = Field(ge=0)


class Revision(Strict):
    revision: int = Field(ge=1)


class Run(Revision):
    epoch: int = Field(ge=0)
    previous: int | None = Field(default=None, ge=1)


class Compare(Strict):
    datasetId: str
    epoch: int = Field(ge=0)
    previous: int = Field(ge=1)


def router(catalog):
    routes = APIRouter(prefix="/api/v1/projects/{project_id}/tools/metrics")

    @routes.get("")
    def metrics(project_id: str):
        with catalog.connection() as db:
            catalog.project_row(db, project_id)
            return store.current(db, project_id)

    @routes.get("/{key}/history")
    def history(project_id: str, key: str):
        with catalog.connection() as db:
            return store.history(db, project_id, key)

    def save(project, body, key=None):
        data = catalog.dataset(project, body.datasetId)
        validate(data, body.spec)
        return store.save(catalog, data, body, key)

    @routes.post("")
    def create(project_id: str, body: Definition):
        return save(project_id, body)

    @routes.post("/{key}/edit")
    def edit(project_id: str, key: str, body: Definition):
        return save(project_id, body, key)

    @routes.post("/{key}/delete")
    def remove(project_id: str, key: str, body: Revision):
        return store.remove(catalog, project_id, key, body.revision)

    @routes.post("/{key}/calculate")
    def report(project_id: str, key: str, body: Run):
        with catalog.connection() as db:
            entry = store.selected(db, project_id, key, body.revision)
        data = catalog.dataset(project_id, entry["datasetId"])
        previous = None
        if body.previous is not None:
            previous = catalog.dataset(project_id, data["id"], body.previous)
        with catalog.connection() as db:
            require_current(db, data, body.epoch)
        result = calculate(catalog, data, validate(data, entry["spec"]), previous)
        with catalog.connection() as db:
            require_current(db, data, body.epoch)
            store.selected(db, project_id, key, body.revision)
        return result

    @routes.post("/changes")
    def changes(project_id: str, body: Compare):
        data = catalog.dataset(project_id, body.datasetId)
        previous = catalog.dataset(project_id, body.datasetId, body.previous)
        if previous["versionId"] == data["versionId"]:
            raise Problem("invalid")
        with catalog.connection() as db:
            require_current(db, data, body.epoch)
            entries = [m for m in store.current(db, project_id) if m["datasetId"] == body.datasetId]
        missing = completeness(catalog, data, previous)
        results = []
        for entry in entries:
            spec = validate(data, entry["spec"])
            calculation = calculate(catalog, data, spec, previous, scenarios=False)
            results.append({"metric": entry, "result": calculation})
        with catalog.connection() as db:
            require_current(db, data, body.epoch)
            if entries != [
                m for m in store.current(db, project_id) if m["datasetId"] == body.datasetId
            ]:
                raise Problem("metric_changed", 409)
        return {
            "previous": previous["versionId"],
            "rowsBefore": previous["rows"],
            "sameUpload": previous["sourceVersionId"] == data["sourceVersionId"],
            "missing": missing,
            "results": results,
        }

    return routes
