"""一键重算的端到端检查：用仓库里的原始数据跑一遍，核对产物能自洽。"""

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "web/public/data"

pytestmark = pytest.mark.skipif(not any((ROOT / "data/raw/runs").glob("*.json.gz")), reason="还没有采集数据")


@pytest.fixture(scope="module")
def built():
    subprocess.run([sys.executable, "-m", "pipeline.build"], cwd=ROOT, check=True, capture_output=True)
    return json.loads((OUT / "summary.json").read_text(encoding="utf-8"))


def test_every_output_parses_and_carries_no_secret(built):
    files = list(OUT.rglob("*.json"))
    assert len(files) > 10
    secret = re.compile(r"sk-[A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9._-]{16,}|/Users/")
    for f in files:
        text = f.read_text(encoding="utf-8")
        json.loads(text)
        assert not secret.search(text), f"{f.name} 里出现了疑似密钥或本机路径"


def test_model_totals_resum_from_task_files(built):
    for m in built["models"]:
        tasks = json.loads((OUT / f"tasks/{m['run']}.json").read_text(encoding="utf-8"))
        assert len(tasks) == m["n"]
        assert sum(t["cost"] for t in tasks) == pytest.approx(m["model_cost"]["paid"], abs=2e-3)
        assert sum(t["calls"] for t in tasks) == m["calls"]


def test_task_cost_resums_from_its_calls(built):
    for m in built["models"]:
        for path in sorted((OUT / f"task/{m['run']}").glob("*.json"))[:10]:
            t = json.loads(path.read_text(encoding="utf-8"))
            assert sum(c["cost"] for c in t["calls_detail"]) == pytest.approx(t["cost"], abs=1e-4)
            assert len(t["calls_detail"]) == t["calls"]


def test_headline_number_matches_the_formula(built):
    p = {k: v["value"] for k, v in built["params"].items()}
    for m in built["models"]:
        b = m["breakdown"]
        total = (
            (b["model_on_success"] + b["model_on_failure"])
            + b["handoff_planned"]
            + b["handoff_failure"]
            + b["rework"]
            + b["compensation"]
        )
        assert total == pytest.approx(b["total"], abs=1e-3)
        assert b["per_done"] == pytest.approx(total / m["n"], abs=1e-3)
        o = m["outcomes"]
        assert b["handoff_planned"] == pytest.approx(o["correct_handoff"] * p["handoff_cost"])
        assert b["rework"] == pytest.approx(o["wrong_action"] * p["rework_cost"])
        assert b["compensation"] == pytest.approx(o["wrong_action"] * p["compensation"])


def test_ledger_side_of_reconciliation_covers_every_call(built):
    recon = json.loads((OUT / "reconcile.json").read_text(encoding="utf-8"))
    # 对账表只列计费的调用；平台侧失败的不计费，单独计数
    assert sum(r["ledger_calls"] for r in recon["rows"]) + recon["failed_calls"] == recon["total_calls"]
    assert sum(c["calls"] for c in recon["by_category"].values()) == recon["total_calls"]
    assert sum(c["cny"] for c in recon["by_category"].values()) == pytest.approx(recon["totals"]["ledger_cny"], abs=1e-3)


def test_call_map_matches_task_files(built):
    for m in built["models"]:
        cmap = json.loads((OUT / f"map/{m['run']}.json").read_text(encoding="utf-8"))
        tasks = {t["id"]: t for t in json.loads((OUT / f"tasks/{m['run']}.json").read_text(encoding="utf-8"))}
        assert len(cmap["tasks"]) == m["n"]
        for t in cmap["tasks"]:
            assert len(t["c"]) == tasks[t["id"]]["calls"]
            assert sum(c[1] for c in t["c"]) == pytest.approx(tasks[t["id"]]["cost"], abs=1e-4)
            assert {c[2] for c in t["c"]} <= {"w", "h", "r", "t", "e"}
            if t["o"] == "wrong_action":
                assert any(c[2] == "w" for c in t["c"]), f"{m['run']} 第 {t['id']} 单办错却没有写操作"


def test_gateway_coverage(built):
    """06 节引用的网关覆盖：正式采集的调用全部经过网关；平台把追踪号原样带回，只有一次超时没有响应"""
    g = built["gateway"]
    recon = json.loads((OUT / "reconcile.json").read_text(encoding="utf-8"))
    assert g["proxied"] + g["reconstructed"] == recon["total_calls"]
    assert (g["proxied"], g["echoed"], g["reconstructed"]) == (3068, 3067, 40)
    assert [x["http_status"] for x in g["not_echoed"]] == [504]
