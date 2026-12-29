"""PlexTags backend — FastAPI app. Run with:  uv run uvicorn server.main:app"""

from __future__ import annotations

import threading
from typing import Callable

import urllib3
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from . import classify, evidence, plex, store

# Local Plex servers often use self-signed/plex.direct certs; we skip verify.
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

app = FastAPI(title="PlexTags")


def _cfg() -> dict:
    return store.load_config()


def _server_or_400(cfg: dict) -> dict:
    server = cfg.get("server")
    if not server or not server.get("url"):
        raise HTTPException(400, "No Plex server selected")
    return server


# ---------------------------------------------------------------------- auth

@app.post("/api/auth/pin")
def auth_pin():
    return plex.create_pin(_cfg()["clientId"])


@app.get("/api/auth/pin/{pin_id}")
def auth_pin_check(pin_id: int):
    cfg = _cfg()
    token = plex.check_pin(cfg["clientId"], pin_id)
    if token:
        cfg["plexToken"] = token
        store.save_config(cfg)
    return {"authenticated": bool(token)}


@app.get("/api/auth/status")
def auth_status():
    cfg = _cfg()
    authenticated = bool(cfg.get("plexToken"))
    server = cfg.get("server")
    sections, server_error = None, None
    if authenticated and server:
        try:
            sections = plex.get_sections(server["url"], cfg["clientId"],
                                         server["accessToken"])
        except Exception as e:
            server_error = str(e)
    return {"authenticated": authenticated,
            "server": {"name": server["name"], "url": server["url"]} if server else None,
            "sections": sections, "serverError": server_error}


@app.post("/api/auth/logout")
def auth_logout():
    cfg = _cfg()
    cfg.pop("plexToken", None)
    cfg.pop("server", None)
    store.save_config(cfg)
    return {"ok": True}


# ------------------------------------------------------------------- servers

@app.get("/api/servers")
def servers():
    cfg = _cfg()
    if not cfg.get("plexToken"):
        raise HTTPException(401, "Not authenticated with Plex")
    return plex.discover_servers(cfg["clientId"], cfg["plexToken"])


class ServerChoice(BaseModel):
    name: str
    url: str
    accessToken: str


@app.post("/api/server")
def select_server(choice: ServerChoice):
    cfg = _cfg()
    cfg["server"] = choice.model_dump()
    store.save_config(cfg)
    return {"ok": True}


# ------------------------------------------------------------------- library

@app.get("/api/sections")
def sections():
    cfg = _cfg()
    server = _server_or_400(cfg)
    return plex.get_sections(server["url"], cfg["clientId"], server["accessToken"])


@app.get("/api/sections/{section_id}/items")
def items(section_id: str, kind: str):
    lib = store.load_library(section_id, kind)
    if not lib:
        raise HTTPException(404, "No cached library — refresh first")
    return lib


# One refresh and one classify job per section, each run on a thread so the UI
# can poll progress.
_jobs: dict[str, dict] = {}
_jobs_lock = threading.Lock()


def _start_job(key: str, work: Callable[[dict], None]) -> dict:
    """Run `work(job)` on a thread, or return the job that is still running."""
    with _jobs_lock:
        job = _jobs.get(key)
        if job and job["running"]:
            return job
        job = {"running": True, "done": 0, "total": 0, "error": None}
        _jobs[key] = job

    def run():
        try:
            work(job)
        except Exception as e:
            job["error"] = str(e)
        finally:
            job["running"] = False

    threading.Thread(target=run, daemon=True).start()
    return job


def _job_status(key: str, lost: str) -> dict:
    # The UI only polls a job it started, so a missing one died with a restart.
    return _jobs.get(key) or {"running": False, "done": 0, "total": 0,
                              "error": f"the server restarted during the {lost}"}


class JobRequest(BaseModel):
    kind: str


@app.post("/api/sections/{section_id}/refresh")
def refresh_start(section_id: str, req: JobRequest):
    cfg = _cfg()
    server = _server_or_400(cfg)
    args = (server["url"], cfg["clientId"], server["accessToken"], section_id)

    def work(job: dict):
        def progress(done: int, total: int):
            job.update(done=done, total=total)

        items = plex.fetch_items(*args, req.kind, progress)
        store.save_library(section_id, req.kind, items,
                           plex.fetch_collections(*args))

    return _start_job(f"refresh:{section_id}", work)


@app.get("/api/sections/{section_id}/refresh")
def refresh_status(section_id: str):
    return _job_status(f"refresh:{section_id}", "download")


# ------------------------------------------------------------------ classify

@app.post("/api/sections/{section_id}/classify")
def classify_start(section_id: str, req: JobRequest):
    """Pick new genres for a whole library. The UI stages them; nothing is
    written to Plex, or kept here, by this route."""
    lib = store.load_library(section_id, req.kind)
    if not lib:
        raise HTTPException(404, "No cached library — refresh first")
    if any("synopsis" not in i for i in lib["items"]):
        raise HTTPException(400, "This library was downloaded before synopses "
                                 "were saved. Use Refresh library first")
    key = classify.api_key()
    if not key:
        raise HTTPException(400, f"No Jev key. Add {classify.KEY_NAME}=… to "
                                 f"{classify.KEYS_PATH}")
    # An incomplete title may have genres we do not know about, so the UI could
    # not stage their removal.
    items = [i for i in lib["items"] if i["complete"]]

    def work(job: dict):
        def progress(done: int, total: int, note: str):
            job.update(done=done, total=total, note=note)

        facts = store.load_evidence()
        # Also asks again for titles that had no data: new ones often lack it.
        todo = sorted({imdb for i in items if (imdb := i["ids"].get("imdb"))
                       and not any(facts.get(imdb, {}).values())})
        if todo:
            facts |= evidence.fetch(todo, progress)
            store.save_evidence(facts)
        genres, failed = classify.classify(items, lib["kind"], facts, key, progress)
        job.update(genres=genres, failed=failed)

    return _start_job(f"classify:{section_id}", work)


@app.get("/api/sections/{section_id}/classify")
def classify_status(section_id: str):
    return _job_status(f"classify:{section_id}", "classification")


# --------------------------------------------------------------------- apply

class Edit(BaseModel):
    ratingKey: str
    title: str | None = None
    add: list[str] = []
    remove: list[str] = []


class CollectionUpdate(BaseModel):
    ratingKey: str
    title: str
    newTitle: str | None = None
    newSummary: str | None = None


class CollectionDelete(BaseModel):
    ratingKey: str
    title: str


class ApplyRequest(BaseModel):
    kind: str
    edits: list[Edit]
    collectionEdits: list[Edit] = []
    collectionUpdates: list[CollectionUpdate] = []
    collectionDeletes: list[CollectionDelete] = []


@app.post("/api/sections/{section_id}/apply")
def apply(section_id: str, req: ApplyRequest):
    cfg = _cfg()
    server = _server_or_400(cfg)
    args = (server["url"], cfg["clientId"], server["accessToken"])
    results = []
    # Deletes run first so a "delete X then recreate X" tags members into the
    # fresh collection object, not the one about to disappear. Renames/summary
    # edits run last so the membership step above still targets old titles.
    for d in req.collectionDeletes:
        results.append(plex.delete_collection(*args, d.ratingKey, d.title))
    results += plex.apply_edits(*args, section_id, req.kind,
                               [e.model_dump() for e in req.edits])
    results += plex.apply_collection_edits(*args, section_id, req.kind,
                                          [e.model_dump() for e in req.collectionEdits])
    for u in req.collectionUpdates:
        results.append(plex.update_collection(*args, section_id, u.ratingKey,
                                              u.title, u.newTitle, u.newSummary))
    return {"results": results, "ok": all(r["ok"] for r in results)}
