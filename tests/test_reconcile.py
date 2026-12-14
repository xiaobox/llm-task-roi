import pytest

from pipeline.extract import Call
from pipeline.prices import Price, call_cost
from pipeline.reconcile import BillRow, by_category, reconcile

V32 = Price("deepseek-ai/DeepSeek-V3.2", 4.0, 6.0, 0.40)


def call(model, miss, hit, out, role="agent", run="air-zh-v32", day="2026-12-14", ok=True):
    usage = {"prompt_tokens": miss + hit, "completion_tokens": out, "prompt_cache_hit_tokens": hit, "prompt_cache_miss_tokens": miss} if ok else None
    return Call(run=run, role=role, seq=1, model=model, ts_start=f"{day}T10:00:00+08:00", ts_end=f"{day}T10:00:01+08:00", latency_ms=1, http_status=200 if ok else 429, response_id="x" if ok else None, trace_id="t", usage=usage, cost=call_cost(usage, V32))


def test_real_prelude_numbers_reconcile_to_the_cent():
    """2026-12-14 接账本之前的真实调用：两个试跑任务（Agent 与用户模拟器都用 V3.2）加一次直连。

    后台费用明细当时显示：deepseek-ai/DeepSeek-V3.2 168.5260 K tokens，¥0.1844。
    """
    calls = [
        call("deepseek-ai/DeepSeek-V3.2", 6939, 44416, 1065),  # 任务 0 的 Agent 调用合计
        call("deepseek-ai/DeepSeek-V3.2", 9475, 93312, 1575),  # 任务 1 的 Agent 调用合计
        call("deepseek-ai/DeepSeek-V3.2", 6211 + 4776, 0, 197 + 116, role="user"),  # 用户模拟器
        call("deepseek-ai/DeepSeek-V3.2", 326, 0, 118, role="debug"),  # 直连试调
    ]
    (row,) = reconcile(calls, [BillRow("2026-12-14", "deepseek-ai/DeepSeek-V3.2", 168.5260, 0.1844)])
    assert row.ledger_ktokens == pytest.approx(168.526)
    assert row.ledger_cny == pytest.approx(0.1844, abs=5e-5)
    assert row.diff_ktokens == 0 and abs(row.diff_cny) < 1e-4


def test_bill_row_missing_from_ledger_is_listed_not_hidden():
    rows = reconcile([call("deepseek-ai/DeepSeek-V3.2", 1000, 0, 0)], [BillRow("2026-12-14", "Qwen/Qwen3-8B", 0.204, 0.0)])
    by_model = {r.model: r for r in rows}
    assert by_model["Qwen/Qwen3-8B"].ledger_calls == 0 and by_model["Qwen/Qwen3-8B"].diff_ktokens == pytest.approx(-0.204)
    assert by_model["deepseek-ai/DeepSeek-V3.2"].bill_cny is None
    assert by_model["deepseek-ai/DeepSeek-V3.2"].diff_cny == pytest.approx(0.004)


def test_failed_calls_carry_no_tokens_but_are_counted():
    cats = by_category([call("deepseek-ai/DeepSeek-V3.2", 1000, 0, 0), call("deepseek-ai/DeepSeek-V3.2", 0, 0, 0, ok=False), call("deepseek-ai/DeepSeek-V3.2", 1000, 0, 0, run="smoke-x")])
    assert cats["agent"] == {"calls": 2, "failed_calls": 1, "ktokens": 1.0, "cny": 0.004}
    assert cats["debug"]["calls"] == 1
