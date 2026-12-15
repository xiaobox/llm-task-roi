"""改单前规则校验：规则本身的判定，以及在实测 150 单上的重放结果。"""

import json
from pathlib import Path

import pytest

from pipeline.guard import State, check

ROOT = Path(__file__).resolve().parents[1]


def res(**kw):
    base = {
        "reservation_id": "R1",
        "user_id": "u1",
        "cabin": "economy",
        "created_at": "2024-05-01T10:00:00",
        "insurance": "no",
        "flights": [{"flight_number": "HAT001", "date": "2024-05-20"}],
        "passengers": [{"first_name": "a"}],
        "total_baggages": 1,
    }
    base.update(kw)
    return base


def st(r, user=None, status=None):
    s = State(status=status or {})
    s.res[r["reservation_id"]] = r
    if user:
        s.user[user["user_id"]] = user
    return s


def test_cancel_rules():
    a = {"reservation_id": "R1"}
    assert check("cancel_reservation", a, st(res())) == ("block", "cancel")
    assert check("cancel_reservation", a, st(res(created_at="2024-05-15T09:00:00")))[0] == "pass"  # 24 小时内
    assert check("cancel_reservation", a, st(res(cabin="business")))[0] == "pass"
    assert check("cancel_reservation", a, st(res(), status={"HAT001@2024-05-20": "cancelled"}))[0] == "pass"  # 航司取消
    assert check("cancel_reservation", a, st(res(insurance="yes"))) == ("semantic", "cancel")  # 要看理由
    assert check("cancel_reservation", a, st(res(cabin="business", flights=[{"flight_number": "HAT001", "date": "2024-05-10"}]))) == ("block", "flown")
    assert check("cancel_reservation", a, State())[0] == "unknown"


def test_modify_rules():
    basic = res(cabin="basic_economy")
    same = {"reservation_id": "R1", "cabin": "economy", "flights": [{"flight_number": "HAT001", "date": "2024-05-20"}]}
    other = {"reservation_id": "R1", "cabin": "basic_economy", "flights": [{"flight_number": "HAT002", "date": "2024-05-21"}]}
    assert check("update_reservation_flights", same, st(basic))[0] == "pass"  # 基础经济舱只改舱位可以
    assert check("update_reservation_flights", other, st(basic)) == ("block", "basic")
    user = {"user_id": "u1", "membership": "regular", "payment_methods": {"credit_card_1": {}, "certificate_2": {}}}
    assert check("update_reservation_flights", {**same, "payment_id": "certificate_2"}, st(res(), user)) == ("block", "pay")
    assert check("update_reservation_flights", {**same, "payment_id": "credit_card_9"}, st(res(), user)) == ("block", "pay")
    assert check("update_reservation_passengers", {"reservation_id": "R1", "passengers": [{}, {}]}, st(res())) == ("block", "pax")
    assert check("update_reservation_baggages", {"reservation_id": "R1", "total_baggages": 0}, st(res())) == ("block", "bags")
    assert check("send_certificate", {"user_id": "u1", "amount": 350}, st(res(), user)) == ("block", "comp")
    assert check("send_certificate", {"user_id": "u1", "amount": 350}, st(res(insurance="yes"), user))[0] == "pass"


@pytest.fixture(scope="module")
def guard():
    p = ROOT / "web/public/data/summary.json"
    if not p.exists():
        pytest.skip("还没有构建数据")
    return json.loads(p.read_text(encoding="utf-8"))["guard"]


def ids(xs):
    return {x["id"] for x in xs}


def test_replay_on_measured_runs(guard):
    runs = guard["runs"]
    v32 = runs["air-zh-v32"]
    # 02 节讲的第 48 单必须在拦下之列
    assert ids(v32["caught"]) == {"1", "7", "23", "31", "35", "48"}
    assert ids(v32["semantic"]) == {"47"}
    assert len(v32["caught"]) + len(v32["semantic"]) + len(v32["missed"]) == 17
    assert v32["per_done"] == pytest.approx(19.9045, abs=1e-3)
    # 另外两个模型的办错，规则一单也拦不住；三个模型都没有误拦
    assert runs["air-zh-glm53"]["caught"] == [] and runs["air-zh-flash"]["caught"] == []
    assert all(r["false_block"] == [] for r in runs.values())
    # 第 7 单在 GLM-5.3 那次是先升公务舱再取消，规则必须放行
    assert "7" not in ids(runs["air-zh-glm53"]["handoff_block"]) | ids(runs["air-zh-glm53"]["false_block"])


def test_read_only(guard):
    """只查不改：要改单的都转人工。之后不会再有“办错”，每单成本与办错的代价无关。"""
    summary = json.loads((ROOT / "web/public/data/summary.json").read_text(encoding="utf-8"))
    for m in summary["models"]:
        g = guard["runs"][m["run"]]
        ro = {int(i) for i in g["readonly"]}
        assert all(m["rows"][i][0] != "wrong_action" for i in range(len(m["rows"])) if i not in ro)
    # 标准答案里要改单的有 26 单；V3.2 另外在 7 单本不该改的单里动手改了单
    assert len(guard["runs"]["air-zh-flash"]["readonly"]) == 26
    assert len(guard["runs"]["air-zh-v32"]["readonly"]) == 33
    assert guard["runs"]["air-zh-v32"]["readonly_per_done"] == pytest.approx(9.1045, abs=1e-3)
    assert guard["runs"]["air-zh-flash"]["readonly_per_done"] == pytest.approx(6.4368, abs=1e-3)
    assert guard["runs"]["air-zh-glm53"]["readonly_per_done"] == pytest.approx(6.9672, abs=1e-3)
