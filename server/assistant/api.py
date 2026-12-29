"""Table-level assistant endpoints and the connection check."""

from fastapi import APIRouter, Depends
from pydantic import Field

from server.assistant.reply import SCHEMA, sample
from server.assistant.service import Assistant, Preview, Send
from server.core.contracts import Strict
from server.core.errors import Problem
from server.core.serialization import dump, fingerprint
from server.projects.metadata import require_current

VERSION_PATH = "/api/v1/projects/{project_id}/datasets/{dataset_id}/versions/{version_id}"


class Change(Strict):
    enabled: bool


class Confirm(Strict):
    token: str = Field(pattern="^[0-9a-f]{32}$")


class Decision(Strict):
    accept: bool


def router(service: Assistant) -> APIRouter:
    routes = APIRouter()

    def version(project_id: str, dataset_id: str, version_id: int):
        return service.catalog.dataset(project_id, dataset_id, version_id)

    scope = Depends(version)

    @routes.get("/api/v1/assistant")
    def settings():
        return service.settings()

    @routes.post("/api/v1/assistant")
    def toggle(body: Change):
        return service.toggle(body.enabled)

    def demo():
        payload = sample()
        return {
            "purpose": "plan",
            "question": payload["question"],
            "payload": payload,
            "text": dump(payload),
            "signature": fingerprint([payload, SCHEMA]),
        }

    @routes.post("/api/v1/assistant/test-preview")
    def test_preview():
        job = demo()
        return {"prompt": job["text"], "token": service.token(job["signature"])}

    @routes.post("/api/v1/assistant/test")
    def test(body: Confirm):
        return service.submit(None, demo(), body.token)

    @routes.get("/api/v1/assistant/test/{key}")
    def probe(key: str):
        return service.read(None, key)

    @routes.post("/api/v1/assistant/test/{key}/stop")
    def cancel(key: str):
        return service.read(None, key, True)

    @routes.post(VERSION_PATH + "/agent-preview")
    def preview(body: Preview, data=scope):
        return service.preview(data, body)

    @routes.post(VERSION_PATH + "/agent-runs")
    def send(body: Send, data=scope):
        return service.submit(data, service.prepare(data, body)[1], body.token)

    @routes.get(VERSION_PATH + "/agent-runs")
    def history(task: str, data=scope):
        return service.history(data, task)

    @routes.get(VERSION_PATH + "/agent-runs/{key}")
    def get(key: str, data=scope):
        return service.read(data, key)

    @routes.post(VERSION_PATH + "/agent-runs/{key}/stop")
    def stop(key: str, data=scope):
        return service.read(data, key, True)

    @routes.post(VERSION_PATH + "/agent-runs/{key}/decision")
    def decide(key: str, body: Decision, data=scope):
        return service.decide(data, key, body)

    @routes.post(VERSION_PATH + "/investigations/{task}/extend")
    def increase(task: str, data=scope):
        service.target(data, task)
        with service.lock, service.catalog.connection() as db:
            db.execute("begin immediate")
            require_current(db, data, data["epoch"])
            b = service.budget(db, task)
            if b["used"] < b["limit"]:
                raise Problem("invalid", 409)
            db.execute(
                """INSERT INTO assistant_allowance VALUES(?,1)
            ON CONFLICT(task) DO UPDATE SET extra=extra+1""",
                (task,),
            )
            return service.budget(db, task)

    return routes
