# ROUTIX Official Optimization Engines — Installation & Integration Guide

ROUTIX integrates two official, open-source Vehicle Routing Problem (VRP) solvers directly into both the Node.js/TypeScript web backend (`server.ts`) and the standalone Python companion service (`ROUTIX/app.py`).

## Official Repositories & Licenses

| Engine | Official Source Repository | Pinned Version | License |
| --- | --- | --- | --- |
| **PyVRP** | https://github.com/PyVRP/PyVRP | `pyvrp==0.14.1` | MIT License |
| **Google OR-Tools** | https://github.com/google/or-tools | `ortools==9.15.6755` | Apache License 2.0 |

Only official PyPI wheels built from the upstream repositories above are used — no unofficial forks or third-party archives.

## Python Compatibility

- Verified runtime: **Python 3.11.2** (Linux x86_64)
- Compatible range: **Python 3.10–3.12** (64-bit)
- No manual C++ compilation is required on supported platforms; official pre-built wheels install directly via `pip`.

## Installation

### 1. Standard virtual environment (recommended)

```bash
cd ROUTIX
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
```

### 2. Direct user install (managed container / Debian Python 3.11)

If your system Python does not bundle `pip`:

```bash
curl -sS https://bootstrap.pypa.io/get-pip.py -o /tmp/get-pip.py
python3 /tmp/get-pip.py --user --break-system-packages
rm -f /tmp/get-pip.py
python3 -m pip install --user --break-system-packages -r ROUTIX/requirements.txt
```

### 3. Verify Installed Versions

```bash
python3 -c "import importlib.metadata, ortools; print('pyvrp:', importlib.metadata.version('pyvrp')); print('ortools:', ortools.__version__)"
```

Expected output:

```text
pyvrp: 0.14.1
ortools: 9.15.6755
```

## Adapter Architecture

Both engines expose the same Python function interface and strict JSON stdin/stdout CLI contract so they can be used independently in Python or invoked safely by `server.ts` via `child_process.execFile` (no shell interpolation):

- `ROUTIX/pyvrp_adapter.py`
  - Uses PyVRP's official `Model` + Hybrid Genetic Search (`HGS-CVRP`) solver.
  - Supports CVRP, Multi-Depot CVRP (MD-CVRP), customer demands, heterogeneous vehicles (individual capacity, fixed cost, variable distance cost, max route distance), per-depot eligibility via PyVRP routing `Profile`s, optional distance/duration matrices from OSRM, integer scaling (`SCALE = 1000`), and independent post-solve validation.
- `ROUTIX/ortools_adapter.py`
  - Uses Google OR-Tools' official `pywrapcp.RoutingModel` + `GUIDED_LOCAL_SEARCH`.
  - Supports CVRP, Multi-Depot CVRP (`start`/`end` depot arrays), capacity dimension, distance dimension with per-vehicle `max_distance` upper bounds, heterogeneous fixed/variable vehicle costs, `VehicleVar.SetValues` depot eligibility constraints, disjunction penalties for clean infeasible/unassigned reporting, optional OSRM road matrices, and independent post-solve validation.

### Common Interface

```python
result = solve(dataset, constraints=None, config=None)
```

Return payload keys:

- `success` (`bool`)
- `algorithm` (`"pyvrp"` or `"ortools"`)
- `engine_version` (`str`)
- `routes` (`list[dict]`) — depot code, vehicle code, capacity, stops, load, utilization, distance, duration
- `assigned_customers` (`list[str]`)
- `unassigned_customers` (`list[dict]`) — explicit reason for every unassigned customer
- `vehicles_used` (`int`)
- `total_distance` (`float`)
- `distance_source` (`"osrm" | "haversine" | "euclidean" | "matrix"`)
- `execution_time` (`float`, seconds)
- `feasibility` (`dict`) — `feasible`, `capacity_violations`, `eligibility_violations`, `max_distance_violations`, `duplicate_customers`, `errors`
- `error` (`str | None`)

## Deployment Notes

- On Node.js deployments (`npm run build && npm start`), ensure `python3` with `pyvrp==0.14.1` and `ortools==9.15.6755` is on `PATH`.
- Check live solver availability from the running server via `GET /api/solvers/status` or `GET /api/health`.
- If either Python package is unavailable in an environment, ROUTIX automatically disables that solver in the UI and adaptive selector while keeping all native TypeScript engines operational.

## Standalone Python Companion (Optional)

```bash
cd ROUTIX
uvicorn app:app --host 0.0.0.0 --port 8000
```

Endpoints exposed: `GET /api/health`, `GET /api/solvers/status`, `POST /api/optimize`, `POST /api/solve/pyvrp`, `POST /api/solve/ortools`.
