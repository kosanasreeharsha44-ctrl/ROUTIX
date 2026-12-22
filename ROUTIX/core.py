import csv, io, json, math, random, time

def dist(a, b): return math.hypot(a["x"] - b["x"], a["y"] - b["y"])

def parse(name, text):
    if name.lower().endswith(".csv"):
        d = {"depots": [], "customers": []}
        for r in csv.DictReader(io.StringIO(text.lstrip("\ufeff"))):
            r = {k: v for k, v in r.items() if v}
            d["depots" if r.pop("type", "") == "depot" else "customers"].append(r)
    else:
        d = json.loads(text)
    if not d.get("depots") or not d.get("customers"):
        raise ValueError("Dataset needs at least one depot and one customer")
    for key, fields in (("depots", ("x", "y", "vehicles", "capacity")), ("customers", ("x", "y", "demand"))):
        seen = set()
        for n in d[key]:
            n["id"] = str(n.get("id", ""))
            if not n["id"] or n["id"] in seen: raise ValueError(f"Missing or duplicate id in {key}: {n['id']}")
            seen.add(n["id"])
            for f in fields:
                if f not in n: raise ValueError(f"{n['id']}: missing {f}")
                n[f] = float(n[f])
                if not math.isfinite(n[f]) or (f not in ("x", "y") and n[f] < 0): raise ValueError(f"{n['id']}: invalid {f}")
    ids = {x["id"] for x in d["depots"]}
    for c in d["customers"]:
        e = c.get("depots") or []
        c["depots"] = e.split("|") if isinstance(e, str) else [str(x) for x in e]
        if set(c["depots"]) - ids: raise ValueError(f"{c['id']}: unknown eligible depot")
        if not any(ok(c, p) and p["vehicles"] >= 1 and c["demand"] <= p["capacity"] for p in d["depots"]):
            raise ValueError(f"{c['id']}: no eligible depot can carry this demand")
    return d

def ok(c, depot): return not c["depots"] or depot["id"] in c["depots"]
def load(d, cs): return sum(d["customers"][i]["demand"] for i in cs)
def length(d, k, cs):
    p = [d["depots"][k]] + [d["customers"][i] for i in cs] + [d["depots"][k]]
    return sum(dist(a, b) for a, b in zip(p, p[1:]))
def total(d, sol): return sum(length(d, k, cs) for k, cs in sol)

def options(d, sol, i):
    c, out, used = d["customers"][i], [], [0] * len(d["depots"])
    for r, (k, cs) in enumerate(sol):
        used[k] += 1
        dep = d["depots"][k]
        if ok(c, dep) and load(d, cs) + c["demand"] <= dep["capacity"] + 1e-9:
            p = [dep] + [d["customers"][j] for j in cs] + [dep]
            delta, pos = min((dist(p[n], c) + dist(c, p[n+1]) - dist(p[n], p[n+1]), n) for n in range(len(p) - 1))
            out.append((delta, r, pos, k))
    for k, dep in enumerate(d["depots"]):
        if used[k] < int(dep["vehicles"]) and ok(c, dep) and c["demand"] <= dep["capacity"]:
            out.append((2 * dist(dep, c), -1, 0, k))
    return sorted(out)

def repair(d, sol, pool, regret):
    pool = list(pool)
    while pool:
        cand = []
        for i in pool:
            o = options(d, sol, i)
            if not o: return None
            score = (o[1][0] - o[0][0] if len(o) > 1 else 1e18) if regret else -o[0][0]
            cand.append((score, i, o[0]))
        _, i, (_, r, pos, k) = max(cand)
        if r < 0: sol.append([k, [i]])
        else: sol[r][1].insert(pos, i)
        pool.remove(i)
    return sol

def drop(sol, out):
    new = [[k, [i for i in cs if i not in out]] for k, cs in sol]
    return [r for r in new if r[1]]

def destroy(d, sol, op, n, rng):
    ids = [i for _, cs in sol for i in cs]
    if op == "random": return set(rng.sample(ids, n))
    if op == "related":
        s = d["customers"][rng.choice(ids)]
        return set(sorted(ids, key=lambda i: dist(s, d["customers"][i]))[:n])
    gain = {i: (length(d, k, cs) - length(d, k, [j for j in cs if j != i])) * rng.uniform(.7, 1.3) for k, cs in sol for i in cs}
    return set(sorted(ids, key=gain.get, reverse=True)[:n])

def local_search(d, sol, deadline):
    better = True
    while better and time.time() < deadline:
        better = False
        for k, cs in sol:  # 2-opt
            for a in range(len(cs) - 1):
                for b in range(a + 2, len(cs) + 1):
                    new = cs[:a] + cs[a:b][::-1] + cs[b:]
                    if length(d, k, new) < length(d, k, cs) - 1e-9: cs[:], better = new, True
        for i in range(len(d["customers"])):  # relocate, including across depots
            if time.time() >= deadline: break
            new = repair(d, drop(sol, {i}), [i], False)
            if new and total(d, new) < total(d, sol) - 1e-9: sol, better = new, True
    return sol

def initial(d, rng, deadline):
    pool = list(range(len(d["customers"])))
    sol = repair(d, [], pool, True)
    order = sorted(pool, key=lambda i: -d["customers"][i]["demand"])
    while sol is None and time.time() < deadline:
        sol = []
        for i in order:
            sol = repair(d, sol, [i], False)
            if sol is None: break
        rng.shuffle(order)
    if sol is None: raise ValueError("No feasible solution found: check fleet size and capacity")
    return sol

def alns(d, seconds, seed=0, start=None):
    rng, t0 = random.Random(seed), time.time()
    cur = best = start or initial(d, rng, t0 + seconds)
    history = [(0, total(d, best))]
    w = {(o, r): 1.0 for o in ("random", "related", "worst") for r in (False, True)}
    n, t0_cost = len(d["customers"]), total(d, cur)
    while (frac := (time.time() - t0) / seconds) < .9:
        op = rng.choices(list(w), list(w.values()))[0]
        out = destroy(d, cur, op[0], rng.randint(1, max(1, min(30, n // 4))), rng)
        new = repair(d, drop(cur, out), out, op[1])
        score = .1
        if new:
            delta = total(d, new) - total(d, cur)
            if total(d, new) < total(d, best) - 1e-9:
                best, cur, score = new, new, 5
                history.append((round(time.time() - t0, 2), total(d, best)))
            elif delta < 0 or rng.random() < math.exp(-delta / (.01 * t0_cost * (1 - frac) + 1e-9)):
                cur, score = new, 2 if delta < 0 else .5
        w[op] = max(.05, .9 * w[op] + .1 * score)
    best = local_search(d, [[k, list(c)] for k, c in best], t0 + seconds)
    history.append((round(time.time() - t0, 2), total(d, best)))
    return best, history

def ortools_solve(d, seconds):
    from ortools.constraint_solver import pywrapcp, routing_enums_pb2
    D, C = d["depots"], d["customers"]
    V = [k for k, p in enumerate(D) for _ in range(min(int(p["vehicles"]), len(C)))]
    nodes = D + C
    m = pywrapcp.RoutingIndexManager(len(nodes), len(V), V, V)
    r = pywrapcp.RoutingModel(m)
    cost = r.RegisterTransitCallback(lambda a, b: round(1000 * dist(nodes[m.IndexToNode(a)], nodes[m.IndexToNode(b)])))
    r.SetArcCostEvaluatorOfAllVehicles(cost)
    dem = r.RegisterUnaryTransitCallback(lambda a: round(1000 * nodes[m.IndexToNode(a)].get("demand", 0)))
    r.AddDimensionWithVehicleCapacity(dem, 0, [round(1000 * D[k]["capacity"]) for k in V], True, "load")
    for k in range(len(D)):
        if k not in V: r.AddDisjunction([m.NodeToIndex(k)], 0)
    for j, c in enumerate(C):
        if c["depots"]:
            r.VehicleVar(m.NodeToIndex(len(D) + j)).SetValues([-1] + [v for v, k in enumerate(V) if D[k]["id"] in c["depots"]])
    p = pywrapcp.DefaultRoutingSearchParameters()
    p.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PARALLEL_CHEAPEST_INSERTION
    p.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    p.time_limit.FromMilliseconds(int(seconds * 1000))
    s = r.SolveWithParameters(p)
    if not s: return None
    sol = []
    for v, k in enumerate(V):
        i, cs = s.Value(r.NextVar(r.Start(v))), []
        while not r.IsEnd(i):
            cs.append(m.IndexToNode(i) - len(D))
            i = s.Value(r.NextVar(i))
        if cs: sol.append([k, cs])
    return sol

def validate(d, routes):
    D, C = {x["id"]: x for x in d["depots"]}, {x["id"]: x for x in d["customers"]}
    errors, seen, used = [], [], {}
    for n, r in enumerate(routes, 1):
        dep = D.get(r["depot"])
        if not dep or any(i not in C for i in r["customers"]):
            errors.append(f"Route {n}: unknown id"); continue
        used[r["depot"]] = used.get(r["depot"], 0) + 1
        seen += r["customers"]
        if sum(C[i]["demand"] for i in r["customers"]) > dep["capacity"] + 1e-6: errors.append(f"Route {n}: over capacity")
        if any(not ok(C[i], dep) for i in r["customers"]): errors.append(f"Route {n}: ineligible depot")
        p = [dep] + [C[i] for i in r["customers"]] + [dep]
        if abs(sum(dist(a, b) for a, b in zip(p, p[1:])) - r["distance"]) > 1e-6: errors.append(f"Route {n}: distance mismatch")
    if sorted(seen) != sorted(C): errors.append("Each customer must be served exactly once")
    errors += [f"{k}: too many vehicles" for k, v in used.items() if v > D[k]["vehicles"]]
    return errors

def optimize(d, seconds=10, seed=0):
    log, start = [], None
    try:
        start = ortools_solve(d, max(1, seconds * .4))
        log.append(f"OR-Tools: {total(d, start):.2f}" if start else "OR-Tools: no solution")
    except Exception as e:
        log.append(f"OR-Tools failed: {e!r}")
    sol, history = alns(d, seconds * .6, seed, start)
    log.append(f"ALNS + local search: {total(d, sol):.2f}")
    routes = [{"depot": d["depots"][k]["id"], "customers": [d["customers"][i]["id"] for i in cs],
               "load": load(d, cs), "distance": length(d, k, cs)} for k, cs in sol]
    errors = validate(d, routes)
    return {"routes": routes, "total": total(d, sol), "feasible": not errors, "errors": errors, "history": history, "log": log}
