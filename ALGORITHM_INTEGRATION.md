# ROUTIX Algorithm Integration & Verification Report

**Status:** All six optimisation algorithms are installed, connected, and verified against `ROUTIX/datasets/DEMO.json`.

Google OR-Tools (`9.15.6755`, Apache-2.0) and PyVRP (`0.14.1`, MIT) have been installed from official PyPI binary wheels into the project-local Python virtual environment (`.venv/`) and wired automatically into `server.ts`.

---

## 1. Six-Algorithm Inventory

| Algorithm ID | Display Name | Implementation | Upstream Open-Source Repo | License | Runtime Status |
|---|---|---|---|---|---|
| `ortools` | Google OR-Tools | `ROUTIX/ortools_adapter.py` | `https://github.com/google/or-tools` | Apache-2.0 | **Ready (`ortools 9.15.6755`)** |
| `pyvrp` | PyVRP | `ROUTIX/pyvrp_adapter.py` | `https://github.com/PyVRP/PyVRP` | MIT | **Ready (`pyvrp 0.14.1`)** |
| `graph-matching` | Graph Matching | `src/lib/optimizer.ts` (`solveGraphMatching`) | Native ROUTIX TypeScript implementation | Project | **Ready** |
| `tabu` | Tabu Search | `src/lib/optimizer.ts` | Native ROUTIX TypeScript implementation | Project | **Ready** |
| `vns` | Variable Neighbourhood Search (VNS) | `src/lib/optimizer.ts` | Native ROUTIX TypeScript implementation | Project | **Ready** |
| `hybrid` | Adaptive Algorithm Selection / Hybrid | `src/lib/optimizer.ts` + `src/lib/adaptiveEngine.ts` | Native ROUTIX TypeScript implementation | Project | **Ready** |

---

## 2. Environment & Setup Details

- **Python Runtime:** `Python 3.11.2` (`x86_64`, `glibc 2.36`), virtual environment at `.venv/` (ignored by git and ESLint).
- **Pip Bootstrap:** Official `pip 26.3.1` wheel downloaded from PyPI and verified via SHA-256 checksum into `.venv/`.
- **Installed Open-Source Packages (`.venv/`):**
  - `ortools==9.15.6755` (Google OR-Tools — Apache-2.0)
  - `pyvrp==0.14.1` (PyVRP Hybrid Genetic Search — MIT)
  - Supporting dependencies resolved by pip: `vrplib==2.2.0`, `numpy==2.4.6`, `protobuf==6.33.6`, `absl-py==2.5.1`, `immutabledict==4.3.1`, `pandas==3.1.2`, `matplotlib==3.11.2`.
- **Automatic Server Detection:** `server.ts` resolves `.venv/bin/python3` first (falling back to `.venv/bin/python`, `.venv/Scripts/python.exe`, or system `python3`).
- **Reproducible local install:**
  ```bash
  python3 -m venv .venv
  source .venv/bin/activate
  pip install -r ROUTIX/requirements.txt
  ```

---

## 3. Common Input Adapter & Constraint Matrix

| Constraint | OR-Tools (`ortools_adapter.py`) | PyVRP (`pyvrp_adapter.py`) | TS Solvers (`graph-matching`, `tabu`, `vns`, `hybrid`) |
|---|---|---|---|
| Multiple depots | Enforced | Enforced | Enforced |
| Eligible depots (`eligibleDepots`) | Enforced | Enforced | Enforced |
| Heterogeneous fleet capacities | Enforced | Enforced | Enforced |
| Customer demands | Enforced | Enforced | Enforced |
| Per-vehicle `maxDistance` | Enforced | Enforced | Enforced |
| Planar / Geo coordinates | Enforced | Enforced | Enforced |
| OSRM distance & duration matrix | Supported when passed | Supported when passed | Supported when passed |
| Customer time windows (`timeWindowStart`/`timeWindowEnd`) | **Not enforced** | **Not enforced** | **Post-hoc evaluation only** |
| Customer `serviceDurationMin` | **Not enforced** | **Not enforced** | **Post-hoc duration calculation only** |
| Depot `operatingHoursStart`/`operatingHoursEnd` | **Not enforced** | **Not enforced** | **Not enforced** |
| Depot `maxDailyOrders` | **Not enforced** | **Not enforced** | **Not enforced** |
| Customer `priority` | **Not enforced** | **Not enforced** | Soft influence (tie-breaking / regret ordering) |

Any unsupported or post-hoc constraint present in the active dataset is reported explicitly in the API response (`unsupportedConstraints`), run log, and on Page 3 (`Route Optimisation`).

---

## 4. Execution Isolation & Status Reporting

- **Python adapters (`ortools`, `pyvrp`):** Run in isolated child processes via `execFile(PYTHON_BIN, [adapterScript])` (no shell interpolation), stdin/stdout JSON protocol, `25 MB` output buffer cap, `AbortSignal` termination (`SIGTERM`), and hard timeout (`max(15s, (seconds + 20)s)`).
- **TypeScript solvers:** Run asynchronously with cooperative `AbortSignal` cancellation, per-request hard timeout, strict Zod payload validation, and isolated error handling.
- **Explicit statuses:** `running`, `completed`, `failed`, `infeasible`, `timed-out`.

---

## 5. Verified Execution Results (`ROUTIX/datasets/DEMO.json`)

Executed against the 50-customer multi-depot sample dataset (all 6 feasible, 0 violations):

| Algorithm | Version / Engine | Feasible | Total Distance (units) | Routes | Served | Violations | Runtime |
|---|---|---|---:|---:|---:|---:|---:|
| `pyvrp` | PyVRP `0.14.1` | Yes | **729.3219** | 8 | 50 / 50 | 0 | 2,181 ms |
| `hybrid` | Adaptive Hybrid (TS) | Yes | **729.322** | 8 | 50 / 50 | 0 | 901 ms |
| `vns` | VNS (TS) | Yes | 759.803 | 7 | 50 / 50 | 0 | 1,005 ms |
| `ortools` | Google OR-Tools `9.15.6755` | Yes | 763.0467 | 7 | 50 / 50 | 0 | 2,138 ms |
| `tabu` | Tabu Search (TS) | Yes | 764.707 | 7 | 50 / 50 | 0 | 1,004 ms |
| `graph-matching` | Graph Matching (TS) | Yes | 804.122 | 9 | 50 / 50 | 0 | 18 ms |

---

## 6. Known Limitations

- Time windows, service durations, depot operating hours, and max daily orders are not yet modeled as hard solver constraints inside `ortools_adapter.py` or `pyvrp_adapter.py`.
- No separate external GitHub ZIP archives have been uploaded yet; both `ortools` and `pyvrp` run directly from the official open-source PyPI packages (`google/or-tools` and `PyVRP/PyVRP`).
