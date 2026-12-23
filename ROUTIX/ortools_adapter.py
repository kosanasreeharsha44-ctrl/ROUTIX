"""
ROUTIX Official Google OR-Tools Adapter
Source: https://github.com/google/or-tools (Apache-2.0 License)

Exposes a common interface:
    solve(dataset, constraints=None, config=None) -> dict

Also supports stdin/stdout strict JSON CLI execution for safe Node.js integration:
    echo '<json>' | python3 ROUTIX/ortools_adapter.py
"""

from __future__ import annotations

import json
import math
import sys
import time
from typing import Any

REPO_URL = "https://github.com/google/or-tools"
LICENSE = "Apache-2.0"
SCALE = 1000  # Integer scaling factor for distances, demands, capacities, costs


def get_version() -> str:
    try:
        import ortools
        return str(getattr(ortools, "__version__", "installed"))
    except ImportError:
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
    """Solve CVRP / MD-CVRP using official Google OR-Tools (https://github.com/google/or-tools)."""
    start_time = time.perf_counter()
    version = get_version()

    try:
        from ortools.constraint_solver import pywrapcp, routing_enums_pb2
    except ImportError as exc:
        return {
            "success": False,
            "algorithm": "ortools",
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
                "errors": [f"Google OR-Tools package is not installed: {exc}"],
            },
            "log": [],
            "error": f"Google OR-Tools package is not installed: {exc}",
        }

    constraints = constraints or {}
    config = config or {}

    coord_mode = str(dataset.get("coordinateMode") or "planar")
    distance_unit = str(dataset.get("distanceUnit") or "units")
    avg_speed_kmh = max(1.0, float(dataset.get("avgSpeedKmh") or 40.0))
    seconds = max(0.5, min(120.0, float(config.get("seconds") or 4.0)))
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
            "algorithm": "ortools",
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
            "algorithm": "ortools",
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

    # Pre-check each customer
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
            "algorithm": "ortools",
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
            "log": [f"OR-Tools v{version}: {err_msg}"],
            "error": None,
        }

    log: list[str] = [
        f"OR-Tools v{version} (official Apache-2.0) solving {len(active_depots)} depot(s), {len(eligible_customers)} eligible customer(s), {len(fleet)} vehicle(s), source={distance_source}."
    ]

    try:
        num_depots = len(active_depots)
        num_customers = len(eligible_customers)
        num_nodes = num_depots + num_customers
        num_vehicles = len(fleet)

        # Map local model index -> global matrix index
        model_to_global = [node_index[f"D:{d['code']}"] for d in active_depots] + [
            node_index[f"C:{c['code']}"] for c in eligible_customers
        ]

        dist_int = [
            [max(0, int(round(dist_mat[model_to_global[i]][model_to_global[j]] * SCALE))) for j in range(num_nodes)]
            for i in range(num_nodes)
        ]

        depot_idx_by_code = {d["code"]: idx for idx, d in enumerate(active_depots)}
        starts = [depot_idx_by_code[v["depotCode"]] for v in fleet]
        ends = list(starts)

        manager = pywrapcp.RoutingIndexManager(num_nodes, num_vehicles, starts, ends)
        routing = pywrapcp.RoutingModel(manager)

        # Distance transit callback
        def dist_callback(from_index: int, to_index: int) -> int:
            return dist_int[manager.IndexToNode(from_index)][manager.IndexToNode(to_index)]

        dist_cb_idx = routing.RegisterTransitCallback(dist_callback)

        # Per-vehicle heterogeneous arc cost evaluators + fixed costs
        has_hetero_cost = any(v["costPerUnit"] > 0 for v in fleet) or default_cost_per_unit > 0
        if has_hetero_cost:
            for vi, v in enumerate(fleet):
                unit_c = v["costPerUnit"] if v["costPerUnit"] > 0 else (default_cost_per_unit or 1.0)
                mult = max(0.01, unit_c)

                def make_cost_cb(factor: float):
                    def cost_cb(from_index: int, to_index: int) -> int:
                        d = dist_int[manager.IndexToNode(from_index)][manager.IndexToNode(to_index)]
                        return int(round(d * factor))
                    return cost_cb

                cb_idx = routing.RegisterTransitCallback(make_cost_cb(mult))
                routing.SetArcCostEvaluatorOfVehicle(cb_idx, vi)
        else:
            routing.SetArcCostEvaluatorOfAllVehicles(dist_cb_idx)

        for vi, v in enumerate(fleet):
            fix_c = float(v["fixedCost"] if v["fixedCost"] > 0 else default_fixed_cost)
            if fix_c > 0:
                routing.SetFixedCostOfVehicle(int(round(fix_c * SCALE)), vi)

        # Capacity dimension
        demands_int = [0] * num_depots + [
            max(0, int(round(float(c.get("demand", 0)) * SCALE))) for c in eligible_customers
        ]

        def demand_callback(from_index: int) -> int:
            return demands_int[manager.IndexToNode(from_index)]

        demand_cb_idx = routing.RegisterUnaryTransitCallback(demand_callback)
        capacities_int = [max(1, int(round(v["capacity"] * SCALE))) for v in fleet]
        routing.AddDimensionWithVehicleCapacity(
            demand_cb_idx,
            0,
            capacities_int,
            True,
            "Capacity",
        )

        # Distance dimension with per-vehicle maxDistance constraints
        has_max_dist = any(v.get("maxDistance") is not None for v in fleet)
        max_possible_dist = max(1_000_000, sum(max(row) for row in dist_int) + 1)
        if has_max_dist:
            routing.AddDimension(
                dist_cb_idx,
                0,
                max_possible_dist,
                True,
                "Distance",
            )
            dist_dim = routing.GetDimensionOrDie("Distance")
            for vi, v in enumerate(fleet):
                if v.get("maxDistance") is not None:
                    cap_d = max(1, int(round(float(v["maxDistance"]) * SCALE)))
                    dist_dim.CumulVar(routing.End(vi)).SetMax(cap_d)

        # Customer depot eligibility constraints + disjunction penalty so partial fleets return clean unassigned diagnostics
        max_edge = max((val for row in dist_int for val in row), default=SCALE)
        max_unit_cost = (
            max(
                (v["costPerUnit"] if v["costPerUnit"] > 0 else (default_cost_per_unit or 1.0))
                for v in fleet
            )
            if has_hetero_cost
            else 1.0
        )
        max_fixed_int = max(
            (int(round(float(v["fixedCost"] if v["fixedCost"] > 0 else default_fixed_cost) * SCALE)) for v in fleet),
            default=0,
        )
        worst_round_trip = max_fixed_int + int(round(2 * max_edge * max_unit_cost))
        drop_penalty = max(10_000_000, min(1 << 50, worst_round_trip * 10))

        for ci, c in enumerate(eligible_customers):
            node_idx = num_depots + ci
            r_idx = manager.NodeToIndex(node_idx)
            elig_raw = [str(e) for e in (c.get("eligibleDepots") or []) if e]
            if elig_raw:
                allowed_set = set(elig_raw)
                allowed_vehicles = [vi for vi, v in enumerate(fleet) if v["depotCode"] in allowed_set]
                if allowed_vehicles:
                    # Include -1 so AddDisjunction can drop the customer cleanly if its eligible depots lack capacity
                    routing.VehicleVar(r_idx).SetValues(allowed_vehicles + [-1])
            routing.AddDisjunction([r_idx], drop_penalty)

        search_params = pywrapcp.DefaultRoutingSearchParameters()
        search_params.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PARALLEL_CHEAPEST_INSERTION
        search_params.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
        search_params.time_limit.FromMilliseconds(max(500, int(round(seconds * 1000))))

        solution = routing.SolveWithParameters(search_params)
        if solution is None:
            msg = f"OR-Tools found no solution within {seconds:.1f}s (status={routing.status()})."
            return {
                "success": False,
                "algorithm": "ortools",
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

        routes: list[dict[str, Any]] = []
        assigned_codes: list[str] = []
        assigned_set: set[str] = set()
        total_distance = 0.0
        cust_lookup = {str(c["code"]): c for c in eligible_customers}

        for vi, v in enumerate(fleet):
            idx = routing.Start(vi)
            client_codes: list[str] = []
            while not routing.IsEnd(idx):
                node = manager.IndexToNode(idx)
                if node >= num_depots:
                    c = eligible_customers[node - num_depots]
                    client_codes.append(str(c["code"]))
                idx = solution.Value(routing.NextVar(idx))

            if not client_codes:
                continue

            dcode = v["depotCode"]
            dep = active_depots[depot_idx_by_code[dcode]]
            dname = str(dep.get("name", dcode))
            stops: list[dict[str, Any]] = []
            cum_load = 0.0
            rt_dist = 0.0
            rt_dur = 0.0
            prev_m_idx = node_index[f"D:{dcode}"]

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

            cap = float(v["capacity"])
            var_cost_unit = float(v["costPerUnit"]) if v["costPerUnit"] > 0 else default_cost_per_unit
            fix_cost = float(v["fixedCost"]) if v["fixedCost"] > 0 else default_fixed_cost
            var_cost = rt_dist * var_cost_unit

            routes.append({
                "routeIndex": len(routes),
                "depotCode": dcode,
                "depotName": dname,
                "vehicleCode": v["code"],
                "vehicleName": v["name"],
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

        for c in eligible_customers:
            code = str(c["code"])
            if code not in assigned_set:
                elig_raw = [str(x) for x in (c.get("eligibleDepots") or []) if x]
                unassigned.append({
                    "code": code,
                    "name": str(c.get("name", code)),
                    "demand": float(c.get("demand", 0)),
                    "eligibleDepots": elig_raw,
                    "reason": "Left unassigned by OR-Tools due to fleet capacity, max-distance, or depot-eligibility limits.",
                })

        feasibility = _validate_solution(routes, active_depots, raw_customers, fleet, dist_mat, node_index)
        if unassigned and feasibility["feasible"]:
            feasibility["feasible"] = False
            feasibility["errors"].append(f"{len(unassigned)} customer(s) could not be assigned.")

        exec_time = round(time.perf_counter() - start_time, 4)
        log.append(
            f"OR-Tools finished in {exec_time:.3f}s (status={routing.status()}, routes={len(routes)}, assigned={len(assigned_codes)}, unassigned={len(unassigned)}, distance={total_distance:.3f} {distance_unit})."
        )
        return {
            "success": True,
            "algorithm": "ortools",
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
        msg = f"OR-Tools solver error: {exc}"
        return {
            "success": False,
            "algorithm": "ortools",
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
            "algorithm": "ortools",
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
