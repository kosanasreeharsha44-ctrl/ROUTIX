import json, pytest, core
D = {"depots": [{"id": "D1", "x": 0, "y": 0, "vehicles": 2, "capacity": 10}],
     "customers": [{"id": "A", "x": 1, "y": 0, "demand": 6}, {"id": "B", "x": 0, "y": 1, "demand": 6}]}
def test_optimize():
    r = core.optimize(core.parse("a.json", json.dumps(D)), 3)
    assert r["feasible"] and len(r["routes"]) == 2 and r["total"] == pytest.approx(4)
def test_excess_demand():
    bad = json.loads(json.dumps(D)); bad["customers"][0]["demand"] = 11
    with pytest.raises(ValueError): core.parse("a.json", json.dumps(bad))
def test_validator_catches_missing():
    assert core.validate(core.parse("a.json", json.dumps(D)), [])
