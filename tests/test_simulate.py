from pipeline.prices import Price
from pipeline.simulate import INCIDENT_DAYS, SWITCH_DAY, SimTask, simulate_month, task_cost

PRICES = {"cheap": Price("cheap", 0.8, 2.8, 0.23), "rich": Price("rich", 4.0, 6.0, 0.4)}
POOL = {
    "cheap": [SimTask("resolved", 8000, 60000, 1500)] * 5 + [SimTask("not_done", 9000, 70000, 1500)] * 3 + [SimTask("wrong_action", 9000, 80000, 2000)] * 2,
    "rich": [SimTask("resolved", 8000, 60000, 1200)] * 8 + [SimTask("unneeded_handoff", 5000, 20000, 500), SimTask("wrong_action", 9000, 80000, 2000)],
}


def run():
    return simulate_month(POOL, PRICES, "cheap", "rich")


def test_same_seed_reproduces_every_number():
    assert run() == run()
    assert simulate_month(POOL, PRICES, "cheap", "rich", seed=1) != run()


def test_delayed_failures_only_ever_lower_the_success_count():
    for d in run()["days"]:
        assert d["success_final"] <= d["success_asof"] <= d["success_first"]
        assert d["cpst_first"] <= d["cpst_asof"] <= d["cpst_final"]
        assert sum(d["reopen_by_offset"]) == d["silent_failures"]
        if d["settled"]:
            assert d["success_asof"] == d["success_final"]


def test_model_switches_on_the_planned_day():
    days = run()["days"]
    assert {d["model"] for d in days if d["day"] < SWITCH_DAY} == {"cheap"}
    assert {d["model"] for d in days if d["day"] >= SWITCH_DAY} == {"rich"}


def test_cache_incident_drops_hit_rate_and_raises_model_cost():
    days = {d["day"]: d for d in run()["days"]}
    before, during = days[INCIDENT_DAYS[0] - 1], days[INCIDENT_DAYS[0]]
    assert during["incident"] and during["cache_hit_rate"] < before["cache_hit_rate"] * 0.4
    assert during["model_cost_per_task"] > before["model_cost_per_task"] * 2


def test_task_cost_moves_lost_cache_hits_to_full_price():
    t = SimTask("resolved", 1_000_000, 1_000_000, 0)
    assert task_cost(t, PRICES["rich"]) == 4.4
    assert task_cost(t, PRICES["rich"], hit_keep=0.0) == 8.0
