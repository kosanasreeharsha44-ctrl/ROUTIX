"""
ROUTIX Official PyVRP Adapter
Source: https://github.com/PyVRP/PyVRP (MIT License)

Exposes a common interface:
    solve(dataset, constraints=None, config=None) -> dict

Also supports stdin/stdout strict JSON CLI execution for safe Node.js integration:
    echo '<json>' | python3 ROUTIX/pyvrp_adapter.py
"""

from __future__ import annotations

import importlib.metadata
import json
import math
import sys
import time
from typing import Any

REPO_URL = "https://github.com/PyVRP/PyVRP"
LICENSE = "MIT"
SCALE = 1000  # Integer scaling factor for distances, durations, demands, capacities, costs
MISSING_EDGE = 1 << 40


def get_version() -> str:
    try:
        return importlib.metadata.version("pyvrp")
    except importlib.metadata.PackageNotFoundError:
        return "not-installed"


def _haversine_distance(lat1: float, lng1: float, lat2: float, lng2: float, unit: str) -> float:
    earth_km = 6371.0088
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    km = 2 * earth_km * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return km * 0.621371 if unit == "mi" else km


def _pair_distance(a: dict[str, Any], b: dict[str, Any], coord_mode: str, unit: str) -> float:
    if coord_mode == "geo":
        alat = float(a["lat"]) if isinstance(a.get("lat"), (int, float)) else float(a["y"])
        alng = float(a["lng"]) if isinstance(a.get("lng"), (int, float)) else float(a["x"])
        blat = float(b["lat"]) if isinstance(b.get("lat"), (int, float)) else float(b["y"])
        blng = float(b["lng"]) if isinstance(b.get("lng"), (int, float)) else float(b["x"])
        return _haversine_distance(alat, alng, blat, blng, unit)
    return math.hypot(float(a["x"]) - float(b["x"]), float(a["y"]) - float(b["y"]))


def _valid_coord(node: dict[str, Any], coord_mode: str) -> bool:
    try:
        if coord_mode == "geo":
            lat = float(node["lat"]) if isinstance(node.get("lat"), (int, float)) else float(node["y"])
            lng = float(node["lng"]) if isinstance(node.get("lng"), (int, float)) else float(node["x"])
            return math.isfinite(lat) and math.isfinite(lng) and -90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0
        x = float(node["x"])
        y = float(node["y"])
        return math.isfinite(x) and math.isfinite(y)
    except (KeyError, TypeError, ValueError):
        return False


def _expand_fleet(depots: list[dict[str, Any]], vehicles_raw: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    active_depots = {d["code"]: d for d in depots if d.get("active", True)}
    custom = [v for v in (vehicles_raw or []) if v.get("active", True) and v.get("depotCode") in active_depots]

    fleet: list[dict[str, Any]] = []
    for dep in depots:
        if not dep.get("active", True):
            continue
        code = str(dep["code"])
        dep_vehs = [v for v in custom if v.get("depotCode") == code]
        if dep_vehs:
            for v in dep_vehs:
                cap = float(v.get("capacity", 0))
                if cap <= 0:
                    continue
                max_dist = v.get("maxDistance")
                fleet.append({
                    "code": str(v["code"]),
                    "name": str(v.get("name") or v["code"]),
                    "depotCode": code,
                    "capacity": cap,
                    "costPerUnit": max(0.0, float(v.get("costPerUnit", 0) or 0)),
                    "fixedCost": max(0.0, float(v.get("fixedCost", 0) or 0)),
                    "maxDistance": float(max_dist) if isinstance(max_dist, (int, float)) and max_dist > 0 else None,
                })
        else:
            count = max(0, int(dep.get("vehicles", 0) or 0))
            cap = float(dep.get("capacity", 0) or 0)
            if count > 0 and cap > 0:
                for i in range(count):
                    fleet.append({
                        "code": f"{code}-V{i + 1}",
                        "name": f"{dep.get('name', code)} Vehicle {i + 1}",
                        "depotCode": code,
                        "capacity": cap,
                        "costPerUnit": 0.0,
                        "fixedCost": 0.0,
                        "maxDistance": None,
                    })
    return fleet


def _validate_solution(
    routes: list[dict[str, Any]],
    active_depots: list[dict[str, Any]],
    customers: list[dict[str, Any]],
    fleet: list[dict[str, Any]],
    dist_mat: list[list[float]],
    node_index: dict[str, int],
) -> dict[str, Any]:
    dep_codes = {d["code"] for d in active_depots}
    cust_map = {c["code"]: c for c in customers}
    veh_map = {v["code"]: v for v in fleet}
    seen_counts: dict[str, int] = {}
    cap_violations = 0
    elig_violations = 0
    max_dist_violations = 0
    errors: list[str] = []

    for rt in routes:
        dcode = rt["depotCode"]
        vcode = rt["vehicleCode"]
        if dcode not in dep_codes:
            elig_violations += 1
            errors.append(f"Route {rt['routeIndex'] + 1}: depot '{dcode}' is not active.")
        veh = veh_map.get(vcode)
        cap = float(rt["vehicleCapacity"])
        load = 0.0
        recomputed_dist = 0.0
        prev_idx = node_index.get(f"D:{dcode}")
        for code in rt["customers"]:
            seen_counts[code] = seen_counts.get(code, 0) + 1
            cust = cust_map.get(code)
            if not cust:
                errors.append(f"Route {rt['routeIndex'] + 1}: unknown customer '{code}'.")
                continue
            load += max(0.0, float(cust.get("demand", 0)))
            elig = [str(x) for x in (cust.get("eligibleDepots") or []) if x]
            if elig and dcode not in elig:
                elig_violations += 1
                errors.append(f"Customer '{code}' assigned to ineligible depot '{dcode}'.")
            cur_idx = node_index.get(f"C:{code}")
            if prev_idx is not None and cur_idx is not None:
                recomputed_dist += dist_mat[prev_idx][cur_idx]
            prev_idx = cur_idx
        end_idx = node_index.get(f"D:{dcode}")
        if prev_idx is not None and end_idx is not None:
            recomputed_dist += dist_mat[prev_idx][end_idx]

        if load > cap + 1e-6:
            cap_violations += 1
            errors.append(f"Route {rt['routeIndex'] + 1} ({vcode}): load {load:.2f} exceeds capacity {cap:.2f}.")
        if veh and veh.get("maxDistance") is not None and recomputed_dist > float(veh["maxDistance"]) + 1e-4:
            max_dist_violations += 1
            errors.append(
                f"Route {rt['routeIndex'] + 1} ({vcode}): distance {recomputed_dist:.2f} exceeds maxDistance {float(veh['maxDistance']):.2f}."
            )

    duplicates = sorted([code for code, cnt in seen_counts.items() if cnt > 1])
    if duplicates:
        errors.append(f"Duplicate customer assignments detected: {', '.join(duplicates[:10])}.")

    return {
        "feasible": len(errors) == 0,
        "capacity_violations": cap_violations,
        "eligibility_violations": elig_violations,
        "max_distance_violations": max_dist_violations,
        "duplicate_customers": duplicates,
        "errors": errors,
    }


def solve(
    dataset: dict[str, Any],
    constraints: dict[str, Any] | None = None,
    config: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Solve CVRP / MD-CVRP using official PyVRP (https://github.com/PyVRP/PyVRP)."""
    start_time = time.perf_counter()
    version = get_version()

    try:
        from pyvrp import Model
        from pyvrp.stop import MaxRuntime
    except ImportError as exc:
        return {
            "success": False,
            "algorithm": "pyvrp",
            "engine_version": version,
            "repo_url": REPO_URL,
            "license": LICENSE,
            "routes": [],
            "assigned_customers": [],
            "unassigned_customers": [],
            "vehicles_used": 0,
            "total_distance": 0.0,
            "distance_source": "unknown",
            "execution_time": round(time.perf_counter() - start_time, 4),
            "feasibility": {
                "feasible": False,
                "capacity_violations": 0,
                "eligibility_violations": 0,
                "max_distance_violations": 0,
                "duplicate_customers": [],
                "errors": [f"PyVRP package is not installed: {exc}"],
            },
            "log": [],
            "error": f"PyVRP package is not installed: {exc}",
        }

    constraints = constraints or {}
    config = config or {}

    coord_mode = str(dataset.get("coordinateMode") or "planar")
    distance_unit = str(dataset.get("distanceUnit") or "units")
    avg_speed_kmh = max(1.0, float(dataset.get("avgSpeedKmh") or 40.0))
    seconds = max(0.5, min(120.0, float(config.get("seconds") or 4.0)))
    seed = int(config.get("seed") or 0)
    default_cost_per_unit = max(0.0, float(constraints.get("costPerUnit", dataset.get("costPerUnit", 0.0)) or 0.0))
    default_fixed_cost = max(0.0, float(constraints.get("fixedVehicleCost", dataset.get("fixedVehicleCost", 0.0)) or 0.0))

    raw_depots = list(dataset.get("depots") or [])
    raw_customers = list(dataset.get("customers") or [])
    raw_vehicles = list(dataset.get("vehicles") or [])

    active_depots = [d for d in raw_depots if d.get("active", True) and _valid_coord(d, coord_mode)]
    if not active_depots:
        msg = "No active depots with valid coordinates found."
        return {
            "success": False,
            "algorithm": "pyvrp",
            "engine_version": version,
            "repo_url": REPO_URL,
            "license": LICENSE,
            "routes": [],
            "assigned_customers": [],
            "unassigned_customers": [],
            "vehicles_used": 0,
            "total_distance": 0.0,
            "distance_source": str(dataset.get("distanceSource") or ("haversine" if coord_mode == "geo" else "euclidean")),
            "execution_time": round(time.perf_counter() - start_time, 4),
            "feasibility": {
                "feasible": False,
                "capacity_violations": 0,
                "eligibility_violations": 0,
                "max_distance_violations": 0,
                "duplicate_customers": [],
                "errors": [msg],
            },
            "log": [msg],
            "error": msg,
        }

    fleet = _expand_fleet(active_depots, raw_vehicles)
    if not fleet:
        msg = "No active vehicles with positive capacity are available."
        return {
            "success": False,
            "algorithm": "pyvrp",
            "engine_version": version,
            "repo_url": REPO_URL,
            "license": LICENSE,
            "routes": [],
            "assigned_customers": [],
            "unassigned_customers": [
                {
                    "code": str(c.get("code", "")),
                    "name": str(c.get("name", "")),
                    "demand": float(c.get("demand", 0)),
                    "eligibleDepots": [str(x) for x in (c.get("eligibleDepots") or [])],
                    "reason": msg,
                }
                for c in raw_customers
            ],
            "vehicles_used": 0,
            "total_distance": 0.0,
            "distance_source": str(dataset.get("distanceSource") or ("haversine" if coord_mode == "geo" else "euclidean")),
            "execution_time": round(time.perf_counter() - start_time, 4),
            "feasibility": {
                "feasible": False,
                "capacity_violations": 0,
                "eligibility_violations": 0,
                "max_distance_violations": 0,
                "duplicate_customers": [],
                "errors": [msg],
            },
            "log": [msg],
            "error": msg,
        }

    # Build node index over ALL active_depots + raw_customers to match supplied distanceMatrix indexing
    supplied_dist = dataset.get("distanceMatrix")
    supplied_dur = dataset.get("durationMatrixMin")
    all_nodes = active_depots + raw_customers
    expected_n = len(all_nodes)
    use_supplied_matrix = (
        isinstance(supplied_dist, list)
        and len(supplied_dist) == expected_n
        and all(isinstance(row, list) and len(row) == expected_n for row in supplied_dist)
    )
    use_supplied_dur = (
        use_supplied_matrix
        and isinstance(supplied_dur, list)
        and len(supplied_dur) == expected_n
        and all(isinstance(row, list) and len(row) == expected_n for row in supplied_dur)
    )

    if use_supplied_matrix:
        distance_source = str(dataset.get("distanceSource") or "osrm")
        dist_mat = [[max(0.0, float(supplied_dist[i][j])) for j in range(expected_n)] for i in range(expected_n)]
    else:
        distance_source = "haversine" if coord_mode == "geo" else "euclidean"
        dist_mat = [
            [
                0.0 if i == j else (
                    _pair_distance(all_nodes[i], all_nodes[j], coord_mode, distance_unit)
                    if _valid_coord(all_nodes[i], coord_mode) and _valid_coord(all_nodes[j], coord_mode)
                    else 1e9
                )
                for j in range(expected_n)
            ]
            for i in range(expected_n)
        ]

    speed_units_per_min = (avg_speed_kmh * 0.621371 if distance_unit == "mi" else avg_speed_kmh) / 60.0
    if use_supplied_dur:
        dur_mat = [[max(0.0, float(supplied_dur[i][j])) for j in range(expected_n)] for i in range(expected_n)]
    else:
        dur_mat = [
            [0.0 if i == j else (dist_mat[i][j] / speed_units_per_min if speed_units_per_min > 0 else 0.0) for j in range(expected_n)]
            for i in range(expected_n)
        ]

    node_index: dict[str, int] = {}
    for di, d in enumerate(active_depots):
        node_index[f"D:{d['code']}"] = di
    for ci, c in enumerate(raw_customers):
        node_index[f"C:{c['code']}"] = len(active_depots) + ci

    # Pre-check each customer for hard feasibility before modeling
    depot_max_cap: dict[str, float] = {}
    for v in fleet:
        dc = v["depotCode"]
        depot_max_cap[dc] = max(depot_max_cap.get(dc, 0.0), v["capacity"])

    unassigned: list[dict[str, Any]] = []
    eligible_customers: list[dict[str, Any]] = []
    dep_code_set = {d["code"] for d in active_depots}
    seen_input_codes: set[str] = set()

    for c in raw_customers:
        code = str(c.get("code", "")).strip()
        demand = max(0.0, float(c.get("demand", 0) or 0))
        elig_raw = [str(x) for x in (c.get("eligibleDepots") or []) if x]
        if code in seen_input_codes:
            unassigned.append({
                "code": code,
                "name": str(c.get("name", code)),
                "demand": demand,
                "eligibleDepots": elig_raw,
                "reason": f"Duplicate customer code '{code}' in dataset.",
            })
            continue
        seen_input_codes.add(code)

        if not _valid_coord(c, coord_mode):
            unassigned.append({
                "code": code,
                "name": str(c.get("name", code)),
                "demand": demand,
                "eligibleDepots": elig_raw,
                "reason": "Invalid or missing coordinates.",
            })
            continue

        allowed = [dc for dc in elig_raw if dc in dep_code_set] if elig_raw else [d["code"] for d in active_depots]
        if not allowed:
            unassigned.append({
                "code": code,
                "name": str(c.get("name", code)),
                "demand": demand,
                "eligibleDepots": elig_raw,
                "reason": f"No eligible active depot available (allowed: {', '.join(elig_raw) or 'none'}).",
            })
            continue

        vehs_allowed = [v for v in fleet if v["depotCode"] in allowed]
        if not vehs_allowed:
            unassigned.append({
                "code": code,
                "name": str(c.get("name", code)),
                "demand": demand,
                "eligibleDepots": elig_raw,
                "reason": f"Eligible depot(s) {', '.join(allowed)} have no active vehicles.",
            })
            continue

        max_cap = max(v["capacity"] for v in vehs_allowed)
        if demand > max_cap + 1e-6:
            unassigned.append({
                "code": code,
                "name": str(c.get("name", code)),
                "demand": demand,
                "eligibleDepots": elig_raw,
                "reason": f"Customer demand ({demand:.2f}) exceeds maximum single-vehicle capacity ({max_cap:.2f}) across eligible depots.",
            })
            continue

        eligible_customers.append(c)

    if not eligible_customers:
        err_msg = "No customers satisfied coordinate, depot eligibility, and single-vehicle capacity constraints."
        return {
            "success": True,
            "algorithm": "pyvrp",
            "engine_version": version,
            "repo_url": REPO_URL,
            "license": LICENSE,
            "routes": [],
            "assigned_customers": [],
            "unassigned_customers": unassigned,
            "vehicles_used": 0,
            "total_distance": 0.0,
            "distance_source": distance_source,
            "execution_time": round(time.perf_counter() - start_time, 4),
            "feasibility": {
                "feasible": False,
                "capacity_violations": 0,
                "eligibility_violations": 0,
                "max_distance_violations": 0,
                "duplicate_customers": [],
                "errors": [err_msg],
            },
            "log": [f"PyVRP v{version}: {err_msg}"],
            "error": None,
        }

    # Build PyVRP Model
    log: list[str] = [
        f"PyVRP v{version} (official MIT) solving {len(active_depots)} depot(s), {len(eligible_customers)} eligible customer(s), {len(fleet)} vehicle(s), source={distance_source}."
    ]
    try:
        model = Model()
        depot_locs = []
        depot_objs = []
        for d in active_depots:
            x = float(d["lng"]) if coord_mode == "geo" and isinstance(d.get("lng"), (int, float)) else float(d["x"])
            y = float(d["lat"]) if coord_mode == "geo" and isinstance(d.get("lat"), (int, float)) else float(d["y"])
            loc = model.add_location(x, y, name=str(d["code"]))
            depot_locs.append(loc)
            depot_objs.append(model.add_depot(loc, name=str(d["code"])))

        try:
            from pyvrp import constants as pyvrp_constants
            pyvrp_max_val = int(getattr(pyvrp_constants, "MAX_VALUE", 1 << 44))
        except Exception:
            pyvrp_max_val = 1 << 44

        # Compute max finite distance and duration across matrix
        max_edge_val = 0.0
        for row in dist_mat:
            for val in row:
                if val < 1e8 and val > max_edge_val:
                    max_edge_val = val

        # Dynamically choose dist_scale so edge integers stay safe across tiny planar and huge geo instances
        dist_scale = float(SCALE)
        if max_edge_val * dist_scale > 100_000_000.0:
            dist_scale = max(1.0, 100_000_000.0 / max(1.0, max_edge_val))
        max_edge_int = max(1, int(round(max_edge_val * dist_scale)))

        # Compute true unit distance costs and fixed costs for every vehicle in fleet
        veh_unit_costs = [
            float(v["costPerUnit"] if v["costPerUnit"] > 0 else (default_cost_per_unit if default_cost_per_unit > 0 else 1.0))
            for v in fleet
        ]
        veh_fixed_costs = [
            float(v["fixedCost"] if v["fixedCost"] > 0 else default_fixed_cost)
            for v in fleet
        ]
        max_unit_cost_raw = max(veh_unit_costs, default=1.0)
        max_fixed_cost_raw = max(veh_fixed_costs, default=0.0)
        num_clients = max(1, len(eligible_customers))

        # Keep cost_scale balanced so fixedCost and costPerUnit * distance share the EXACT same integer currency scale,
        # AND total client prizes remain safely below pyvrp_max_val to avoid internal overflow.
        total_prize_budget = max(1_000_000, pyvrp_max_val // 16)
        max_prize_per_client = max(100_000, total_prize_budget // num_clients)
        worst_round_trip_raw = max_fixed_cost_raw + 2.0 * max_edge_val * max_unit_cost_raw
        # Desired factor: 10.0 gives 0.1-unit currency resolution while matching dist_scale
        denom = max(1.0, worst_round_trip_raw * dist_scale * 10.0)
        cost_scale = min(10.0, float(max_prize_per_client) / denom)
        # Ensure positive integer unit_distance_cost for the most expensive vehicle while preserving relative ratios
        if max_unit_cost_raw * cost_scale < 1.0:
            cost_scale = 1.0 / max(1e-9, max_unit_cost_raw)

        unit_costs_int = [max(1, int(round(uc * cost_scale))) for uc in veh_unit_costs]
        fixed_costs_int = [max(0, int(round(fc * cost_scale * dist_scale))) for fc in veh_fixed_costs]

        # Recompute exact integer worst-case round-trip cost and set prize strictly dominating it (10x margin)
        worst_round_trip_int = max(fixed_costs_int, default=0) + 2 * max_edge_int * max(unit_costs_int, default=1)
        prize_int = min(max_prize_per_client, max(1_000_000, worst_round_trip_int * 10))
        if prize_int <= worst_round_trip_int:
            prize_int = max(worst_round_trip_int * 2, min(pyvrp_max_val // (num_clients * 4), worst_round_trip_int + 1_000_000))

        client_locs = []
        client_allowed_depots: list[set[str]] = []
        dep_codes_all = {d["code"] for d in active_depots}
        for c in eligible_customers:
            x = float(c["lng"]) if coord_mode == "geo" and isinstance(c.get("lng"), (int, float)) else float(c["x"])
            y = float(c["lat"]) if coord_mode == "geo" and isinstance(c.get("lat"), (int, float)) else float(c["y"])
            loc = model.add_location(x, y, name=str(c["code"]))
            client_locs.append(loc)
            elig_raw = [str(e) for e in (c.get("eligibleDepots") or []) if e]
            allowed_set = {dc for dc in elig_raw if dc in dep_codes_all} if elig_raw else set(dep_codes_all)
            client_allowed_depots.append(allowed_set)
            demand_int = max(0, int(round(float(c.get("demand", 0)) * SCALE)))
            # Mark optional with strictly dominating prize so infeasible/over-capacity fleets return explicit unassigned customers
            model.add_client(
                loc,
                delivery=[demand_int],
                required=False,
                prize=prize_int,
                name=str(c["code"]),
            )

        # Create one routing profile per depot to enforce customer depot eligibility cleanly
        depot_profiles = [model.add_profile(name=f"P_{d['code']}") for d in active_depots]
        all_py_locs = depot_locs + client_locs
        all_matrix_idxs = [node_index[f"D:{d['code']}"] for d in active_depots] + [
            node_index[f"C:{c['code']}"] for c in eligible_customers
        ]

        # Build allowed boolean per (depot_idx, py_loc_idx)
        num_d = len(active_depots)
        for di, d in enumerate(active_depots):
            dcode = d["code"]
            prof = depot_profiles[di]
            allowed_loc_mask = [i == di for i in range(num_d)] + [
                (dcode in client_allowed_depots[ci]) for ci in range(len(eligible_customers))
            ]
            for i_pos, frm_loc in enumerate(all_py_locs):
                mi = all_matrix_idxs[i_pos]
                for j_pos, to_loc in enumerate(all_py_locs):
                    if i_pos == j_pos:
                        model.add_edge(frm_loc, to_loc, distance=0, duration=0, profile=prof)
                        continue
                    if not (allowed_loc_mask[i_pos] and allowed_loc_mask[j_pos]):
                        continue
                    mj = all_matrix_idxs[j_pos]
                    dist_int = max(0, int(round(dist_mat[mi][mj] * dist_scale)))
                    dur_int = max(0, int(round(dur_mat[mi][mj] * dist_scale)))
                    model.add_edge(frm_loc, to_loc, distance=dist_int, duration=dur_int, profile=prof)

        # Add heterogeneous vehicle types (one VehicleType per individual vehicle slot to track exact vehicle codes & max_distance)
        depot_idx_by_code = {d["code"]: idx for idx, d in enumerate(active_depots)}
        for vi, v in enumerate(fleet):
            di = depot_idx_by_code[v["depotCode"]]
            cap_int = max(1, int(round(v["capacity"] * SCALE)))
            max_dist_kw = {}
            if v.get("maxDistance") is not None:
                max_dist_kw["max_distance"] = max(1, int(round(float(v["maxDistance"]) * dist_scale)))
            model.add_vehicle_type(
                num_available=1,
                capacity=[cap_int],
                start_depot=depot_objs[di],
                end_depot=depot_objs[di],
                fixed_cost=fixed_costs_int[vi],
                unit_distance_cost=unit_costs_int[vi],
                unit_duration_cost=0,
                profile=depot_profiles[di],
                name=v["code"],
                **max_dist_kw,
            )

        safe_missing = min(
            MISSING_EDGE,
            max(max_edge_int * 100, pyvrp_max_val // max(16, 4 * max(unit_costs_int, default=1))),
        )
        res = model.solve(
            stop=MaxRuntime(seconds),
            seed=seed,
            display=False,
            missing_value=safe_missing,
        )

        # Extract routes using exact 0.14.1 ScheduledActivity indexing:
        # s.is_depot() -> active_depots[s.idx], s.is_client() -> eligible_customers[s.idx]
        py_data = model.data()
        routes: list[dict[str, Any]] = []
        assigned_codes: list[str] = []
        assigned_set: set[str] = set()
        total_distance = 0.0

        for rt in res.best.routes():
            vt_name = py_data.vehicle_type(rt.vehicle_type()).name
            veh = next((v for v in fleet if v["code"] == vt_name), None)
            start_dep = active_depots[rt.start_depot()]
            dcode = start_dep["code"]
            dname = str(start_dep.get("name", dcode))
            client_codes: list[str] = []
            for act in rt.schedule():
                if act.is_client():
                    c = eligible_customers[act.idx]
                    client_codes.append(str(c["code"]))
            if not client_codes:
                continue

            # Recompute exact floating-point distance, duration, cumulative load
            stops: list[dict[str, Any]] = []
            cum_load = 0.0
            rt_dist = 0.0
            rt_dur = 0.0
            prev_m_idx = node_index[f"D:{dcode}"]
            cust_lookup = {str(c["code"]): c for c in eligible_customers}
            for code in client_codes:
                c = cust_lookup[code]
                cur_m_idx = node_index[f"C:{code}"]
                leg_d = dist_mat[prev_m_idx][cur_m_idx]
                leg_t = dur_mat[prev_m_idx][cur_m_idx]
                demand = max(0.0, float(c.get("demand", 0)))
                cum_load += demand
                rt_dist += leg_d
                rt_dur += leg_t
                stop_obj: dict[str, Any] = {
                    "code": code,
                    "name": str(c.get("name", code)),
                    "x": float(c["x"]),
                    "y": float(c["y"]),
                    "demand": round(demand, 3),
                    "cumulativeLoad": round(cum_load, 3),
                    "legDistance": round(leg_d, 4),
                    "legDurationMin": round(leg_t, 2),
                }
                if isinstance(c.get("lat"), (int, float)) and isinstance(c.get("lng"), (int, float)):
                    stop_obj["lat"] = float(c["lat"])
                    stop_obj["lng"] = float(c["lng"])
                stops.append(stop_obj)
                assigned_codes.append(code)
                assigned_set.add(code)
                prev_m_idx = cur_m_idx

            end_m_idx = node_index[f"D:{dcode}"]
            rt_dist += dist_mat[prev_m_idx][end_m_idx]
            rt_dur += dur_mat[prev_m_idx][end_m_idx]

            cap = float(veh["capacity"]) if veh else 0.0
            var_cost_unit = float(veh["costPerUnit"]) if veh and veh["costPerUnit"] > 0 else default_cost_per_unit
            fix_cost = float(veh["fixedCost"]) if veh and veh["fixedCost"] > 0 else default_fixed_cost
            var_cost = rt_dist * var_cost_unit
            routes.append({
                "routeIndex": len(routes),
                "depotCode": dcode,
                "depotName": dname,
                "vehicleCode": veh["code"] if veh else vt_name,
                "vehicleName": veh["name"] if veh else vt_name,
                "vehicleCapacity": round(cap, 3),
                "customers": client_codes,
                "stops": stops,
                "load": round(cum_load, 3),
                "utilizationPct": round((cum_load / cap) * 100.0, 2) if cap > 0 else 0.0,
                "distance": round(rt_dist, 4),
                "durationMin": round(rt_dur, 2),
                "variableCost": round(var_cost, 2),
                "fixedCost": round(fix_cost, 2),
                "totalCost": round(var_cost + fix_cost, 2),
            })
            total_distance += rt_dist

        # Identify eligible customers left unassigned by PyVRP (capacity / maxDistance pressure)
        for c in eligible_customers:
            code = str(c["code"])
            if code not in assigned_set:
                elig_raw = [str(x) for x in (c.get("eligibleDepots") or []) if x]
                unassigned.append({
                    "code": code,
                    "name": str(c.get("name", code)),
                    "demand": float(c.get("demand", 0)),
                    "eligibleDepots": elig_raw,
                    "reason": "Left unassigned by PyVRP due to fleet capacity, max-distance, or depot-eligibility limits.",
                })

        feasibility = _validate_solution(routes, active_depots, raw_customers, fleet, dist_mat, node_index)
        if unassigned and feasibility["feasible"]:
            feasibility["feasible"] = False
            feasibility["errors"].append(f"{len(unassigned)} customer(s) could not be assigned.")

        exec_time = round(time.perf_counter() - start_time, 4)
        log.append(
            f"PyVRP finished in {exec_time:.3f}s (iters={getattr(res, 'num_iterations', 'n/a')}, routes={len(routes)}, assigned={len(assigned_codes)}, unassigned={len(unassigned)}, distance={total_distance:.3f} {distance_unit})."
        )
        return {
            "success": True,
            "algorithm": "pyvrp",
            "engine_version": version,
            "repo_url": REPO_URL,
            "license": LICENSE,
            "routes": routes,
            "assigned_customers": assigned_codes,
            "unassigned_customers": unassigned,
            "vehicles_used": len(routes),
            "total_distance": round(total_distance, 4),
            "distance_source": distance_source,
            "execution_time": exec_time,
            "feasibility": feasibility,
            "log": log,
            "error": None,
        }
    except Exception as exc:
        msg = f"PyVRP solver error: {exc}"
        return {
            "success": False,
            "algorithm": "pyvrp",
            "engine_version": version,
            "repo_url": REPO_URL,
            "license": LICENSE,
            "routes": [],
            "assigned_customers": [],
            "unassigned_customers": unassigned,
            "vehicles_used": 0,
            "total_distance": 0.0,
            "distance_source": distance_source,
            "execution_time": round(time.perf_counter() - start_time, 4),
            "feasibility": {
                "feasible": False,
                "capacity_violations": 0,
                "eligibility_violations": 0,
                "max_distance_violations": 0,
                "duplicate_customers": [],
                "errors": [msg],
            },
            "log": [*log, msg],
            "error": msg,
        }


def main() -> None:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        result = solve(
            dataset=payload.get("dataset", payload),
            constraints=payload.get("constraints"),
            config=payload.get("config"),
        )
    except Exception as exc:
        result = {
            "success": False,
            "algorithm": "pyvrp",
            "engine_version": get_version(),
            "repo_url": REPO_URL,
            "license": LICENSE,
            "routes": [],
            "assigned_customers": [],
            "unassigned_customers": [],
            "vehicles_used": 0,
            "total_distance": 0.0,
            "distance_source": "unknown",
            "execution_time": 0.0,
            "feasibility": {
                "feasible": False,
                "capacity_violations": 0,
                "eligibility_violations": 0,
                "max_distance_violations": 0,
                "duplicate_customers": [],
                "errors": [f"Adapter input error: {exc}"],
            },
            "log": [],
            "error": f"Adapter input error: {exc}",
        }
    sys.stdout.write(json.dumps(result))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
