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
    point = cpst(rows).per_success
    assert a[0] < point < a[1]


def test_bootstrap_reports_unbounded_upper_end_instead_of_inventing_one():
    rows = [("resolved", 0.1)] + [("not_done", 0.1)] * 9  # 10% 成功率，重抽样常常一个成功都没有
    lo, hi = bootstrap_ci(rows)
    assert lo > 0 and hi is None
    assert bootstrap_ci([("not_done", 0.1)]) is None


def test_roi():
    assert roi(4.0, 8.0) == pytest.approx(1.0)
    assert roi(16.0, 8.0) == pytest.approx(-0.5)
    assert roi(None, 8.0) is None
