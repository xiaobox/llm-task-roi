from pathlib import Path

import pytest

from pipeline.prices import Price, call_cost, load_prices, split_prompt

PRICES = Path(__file__).parent.parent / "data/prices/siliconflow-2026-12-14.json"
V32 = Price("deepseek-ai/DeepSeek-V3.2", 4.0, 6.0, 0.40)


def test_real_smoke_task_matches_hand_calculation():
    # 2026-12-14 试跑任务 0 的真实用量：未命中 6939、命中 44416、输出 1065
    usage = {
        "prompt_tokens": 6939 + 44416,
        "completion_tokens": 1065,
        "prompt_cache_hit_tokens": 44416,
        "prompt_cache_miss_tokens": 6939,
    }
    c = call_cost(usage, V32)
    assert c.total == pytest.approx(0.0519, abs=5e-5)
    assert c.list_total == pytest.approx(0.2118, abs=5e-5)
    assert c.miss + c.hit + c.output == pytest.approx(c.total)


def test_missing_cache_price_falls_back_to_input_price():
    p = Price("x", 2.0, 4.0, None)
    c = call_cost({"prompt_tokens": 1_000_000, "completion_tokens": 0, "prompt_cache_hit_tokens": 600_000}, p)
    assert c.total == pytest.approx(2.0)


def test_discount_scales_paid_but_not_list():
    usage = {"prompt_tokens": 1_000_000, "completion_tokens": 1_000_000}
    c = call_cost(usage, V32, discount=0.8)
    assert c.total == pytest.approx(8.0)
    assert c.list_total == pytest.approx(10.0)


def test_failed_call_costs_nothing():
    assert call_cost(None, V32).total == 0
    assert call_cost({}, V32).total == 0


def test_split_prompt_fallback_to_details():
    assert split_prompt({"prompt_tokens": 100, "prompt_tokens_details": {"cached_tokens": 30}}) == (70, 30)
    assert split_prompt({"prompt_tokens": 100}) == (100, 0)


def test_price_table_loads():
    prices = load_prices(PRICES)
    assert prices["zai-org/GLM-5.3"].output == 28.0
    assert prices["zai-org/GLM-5.3-Flash"].cached == 0.23
    assert prices["Qwen/Qwen3-8B"].cached is None
