from typing import Any
from pathlib import Path
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
import core
import ortools_adapter
import pyvrp_adapter

app = FastAPI(title="ROUTIX")
root = Path(__file__).parent

class Job(BaseModel):
    name: str
    text: str = Field(max_length=2_000_000)
    seconds: float = Field(10, ge=2, le=120)
    seed: int = 0

class AdapterRequest(BaseModel):
    dataset: dict[str, Any]
    constraints: dict[str, Any] | None = None
    config: dict[str, Any] | None = None

@app.get("/")
def home(): return FileResponse(root / "index.html")

@app.get("/api/demo")
def demo(): return FileResponse(root / "datasets/DEMO.json")

@app.get("/api/health")
def health(): return {"status": "ok"}

@app.get("/api/solvers/status")
def solvers_status():
    pyvrp_ver = pyvrp_adapter.get_version()
    ortools_ver = ortools_adapter.get_version()
    return {
        "pyvrp": {
            "available": pyvrp_ver != "not-installed",
            "version": pyvrp_ver,
            "repo_url": pyvrp_adapter.REPO_URL,
            "license": pyvrp_adapter.LICENSE,
        },
        "ortools": {
            "available": ortools_ver != "not-installed",
            "version": ortools_ver,
            "repo_url": ortools_adapter.REPO_URL,
            "license": ortools_adapter.LICENSE,
        },
    }

@app.post("/api/solve/pyvrp")
def solve_pyvrp(req: AdapterRequest):
    return pyvrp_adapter.solve(req.dataset, req.constraints, req.config)

@app.post("/api/solve/ortools")
def solve_ortools(req: AdapterRequest):
    return ortools_adapter.solve(req.dataset, req.constraints, req.config)

@app.post("/api/optimize")
def run(j: Job):
    try:
        d = core.parse(j.name, j.text)
        return {**core.optimize(d, j.seconds, j.seed), "data": d}
    except (ValueError, KeyError, TypeError, AttributeError) as e:
        raise HTTPException(400, str(e))
