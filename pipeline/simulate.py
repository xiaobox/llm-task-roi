"""把 50 个实测任务放大成一个月的线上流水（模拟）。

目的只有一个：演示上线以后看板长什么样、几类典型事件在数字上怎么表现。
做法是对实测任务有放回抽样，所以每一单的 token 用量和结果都来自真实记录，
只有“每天多少单、哪天换模型、哪天出事”是编排出来的。固定随机种子，可逐位复现。

编排了三件事：
1. 第 15 天换模型（switch_from → switch_to）。
2. 第 22、23 天提示词改动把缓存前缀打散，缓存命中率骤降。
3. 隐性失败不会当天暴露：客户在 0–7 天内回来重开，所以每天的 CPST 有“当日初报”和“结算终值”。
"""

from __future__ import annotations

import random
from dataclasses import dataclass

from .metrics import Params, cpst
from .outcomes import SILENT_FAILURES, SUCCESS
from .prices import MILLION, Price

DAYS = 30
SWITCH_DAY = 15
INCIDENT_DAYS = (22, 23)
INCIDENT_HIT_KEEP = 0.2  # 事故期间只剩两成的缓存还能命中
ATTRIBUTION_WINDOW = 7
# 隐性失败在第 0..7 天被发现的概率：多数在三天内回来
REOPEN_WEIGHTS = (0.10, 0.25, 0.22, 0.15, 0.10, 0.08, 0.06, 0.04)
WEEKDAY_FACTOR = (1.10, 1.05, 1.00, 1.00, 1.05, 0.80, 0.75)  # 周一..周日


@dataclass(frozen=True)
class SimTask:
    outcome: str
    miss: int
    hit: int
    out: int


def task_cost(t: SimTask, price: Price, hit_keep: float = 1.0) -> float:
    hit = round(t.hit * hit_keep)
    miss = t.miss + (t.hit - hit)
    return (miss * price.input + hit * price.cached_or_input + t.out * price.output) / MILLION


def simulate_month(
    pool: dict[str, list[SimTask]],
    prices: dict[str, Price],
    switch_from: str,
    switch_to: str,
    params: Params = Params(),
    base_volume: int = 1200,
    seed: int = 20261214,
) -> dict:
    rng = random.Random(seed)
    days = []
    for day in range(1, DAYS + 1):
        model = switch_from if day < SWITCH_DAY else switch_to
        price, tasks = prices[model], pool[model]
        incident = day in INCIDENT_DAYS
        volume = round(base_volume * WEEKDAY_FACTOR[(day - 1) % 7] * rng.uniform(0.95, 1.05))
        rows, first_rows = [], []
        hit_tokens = prompt_tokens = 0
        reopen_by_offset = [0] * (ATTRIBUTION_WINDOW + 1)
        for _ in range(volume):
            t = tasks[rng.randrange(len(tasks))]
            keep = INCIDENT_HIT_KEEP if incident else 1.0
            cost = task_cost(t, price, keep)
            hit_tokens += round(t.hit * keep)
            prompt_tokens += t.miss + t.hit
            rows.append((t.outcome, cost))
            if t.outcome in SILENT_FAILURES:
                # 当天看不出来：系统记的是“已办结”
                first_rows.append(("resolved", cost))
                reopen_by_offset[rng.choices(range(ATTRIBUTION_WINDOW + 1), REOPEN_WEIGHTS)[0]] += 1
            else:
                first_rows.append((t.outcome, cost))

        final, first = cpst(rows, params), cpst(first_rows, params)
        # 站在月末（第 30 天收盘）回看：这一天的隐性失败已经暴露了多少
        age = DAYS - day
        known = sum(reopen_by_offset[: min(age, ATTRIBUTION_WINDOW) + 1])
        silent_total = sum(reopen_by_offset)
        asof_rows, hidden = [], silent_total - known
        for outcome, cost in rows:
            if outcome in SILENT_FAILURES and hidden > 0:
                asof_rows.append(("resolved", cost))
                hidden -= 1
            else:
                asof_rows.append((outcome, cost))
        asof = cpst(asof_rows, params)
        days.append(
            {
                "day": day,
                "weekday": (day - 1) % 7,
                "model": model,
                "volume": volume,
                "success_first": first.n_success,
                "success_asof": asof.n_success,
                "success_final": final.n_success,
                "silent_failures": silent_total,
                "reopen_by_offset": reopen_by_offset,
                "model_cost": round(final.model_on_success + final.model_on_failure, 2),
                "human_cost": round(final.handoff_planned + final.handoff_failure + final.rework + final.compensation, 2),
                "cache_hit_rate": round(hit_tokens / prompt_tokens, 4) if prompt_tokens else 0.0,
                "cpst_first": first.per_done,
                "cpst_asof": asof.per_done,
                "cpst_final": final.per_done,
                "model_cost_per_task": round((final.model_on_success + final.model_on_failure) / volume, 4),
                "settled": age >= ATTRIBUTION_WINDOW,
                "incident": incident,
            }
        )
    return {
        "seed": seed,
        "base_volume": base_volume,
        "attribution_window_days": ATTRIBUTION_WINDOW,
        "switch": {"day": SWITCH_DAY, "from": switch_from, "to": switch_to},
        "incident": {"days": list(INCIDENT_DAYS), "hit_keep": INCIDENT_HIT_KEEP},
        "days": days,
    }
