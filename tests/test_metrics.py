import json
from pathlib import Path

import pytest

from pipeline.metrics import Params, bootstrap_ci, breakeven, cpst, roi, wilson

VECTORS = json.loads((Path(__file__).parent / "vectors/metrics.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", VECTORS["cases"], ids=lambda c: c["name"])
def test_cpst_vectors(case):
    got = cpst([tuple(r) for r in case["rows"]], Params(**case["params"])).as_dict()
    for key, want in case["expect"].items():
        if want is None:
            assert got[key] is None, key
        else:
            assert got[key] == pytest.approx(want), key


@pytest.mark.parametrize("case", VECTORS["breakeven"], ids=lambda c: c["name"])
def test_breakeven_vectors(case):
    got = breakeven([tuple(r) for r in case["cheap"]], [tuple(r) for r in case["rich"]], Params(**case["params"]))
    if case["expect"] is None:
        assert got is None
    else:
        assert got == pytest.approx(case["expect"], abs=1e-4)


def test_wilson_matches_reference_values():
    lo, hi = wilson(25, 50)
    assert (lo, hi) == pytest.approx((0.366, 0.634), abs=1e-3)
    assert wilson(0, 50)[0] == 0.0 and wilson(50, 50)[1] == pytest.approx(1.0)
    assert wilson(0, 0) == (0.0, 1.0)


def test_bootstrap_is_deterministic_and_brackets_the_point_estimate():
    rows = [("resolved", 0.1)] * 30 + [("not_done", 0.1)] * 15 + [("wrong_action", 0.1)] * 5
    a, b = bootstrap_ci(rows), bootstrap_ci(rows)
    assert a == b
    point = cpst(rows).per_done
    assert a[0] < point < a[1]


def test_bootstrap_stays_defined_when_nothing_succeeds():
    lo, hi = bootstrap_ci([("resolved", 0.1)] + [("not_done", 0.1)] * 9)
    assert 0 < lo <= hi
    assert bootstrap_ci([("not_done", 0.1)]) == pytest.approx((10.1, 10.1))
    assert bootstrap_ci([]) is None


def test_dividing_everything_by_agent_successes_would_misrank_two_models():
    """记录为什么分母不用 Agent 成功数：总花费更低的方案会被排到后面。"""
    p = Params()
    a = [("resolved", 0.0)] * 5 + [("unneeded_handoff", 0.0)] * 5  # 成功率 50%，每 10 单共花 50 元
    b = [("resolved", 4.5)] * 9 + [("unneeded_handoff", 4.5)] * 1  # 成功率 90%，每 10 单共花 55 元
    ca, cb = cpst(a, p), cpst(b, p)
    assert ca.total < cb.total and ca.per_done < cb.per_done
    assert ca.total / ca.n_success > cb.total / cb.n_success  # 错配的算法给出相反的排序


def test_roi():
    assert roi(4.0, 8.0) == pytest.approx(1.0)
    assert roi(16.0, 8.0) == pytest.approx(-0.5)
    assert roi(None, 8.0) is None
