"""单个成功任务成本（Cost per Successful Task，下称 CPST）及其周边指标。

    CPST = ( 全部任务的模型费 × 折扣 + 人工接手费 + 返工费 + 赔偿 ) ÷ 成功任务数

分子里是所有任务的钱（失败的也花了钱），分母里只有成功的任务。

这里的函数只吃 (结果, 模型费) 这样的轻量行，不依赖任何评测框架，
前端计算器用同一组测试向量（tests/vectors/metrics.json）校验实现一致。
"""

from __future__ import annotations

import math
import random
from dataclasses import asdict, dataclass

from .outcomes import SUCCESS

Row = tuple[str, float]  # (结果, 该任务的模型实付)


@dataclass(frozen=True)
class Params:
    handoff_cost: float = 8.0  # 人工坐席接手一单（元）
    rework_cost: float = 20.0  # 办错后返工的人工成本（元）
    compensation: float = 50.0  # 办错后的平均赔偿（元）
    discount: float = 1.0  # 企业折扣系数，1 = 无折扣
    human_baseline: float = 8.0  # 纯人工办成一单（元）


@dataclass(frozen=True)
class Breakdown:
    n: int
    n_success: int
    model_on_success: float  # 成功任务自己的模型费
    model_on_failure: float  # 失败任务烧掉的模型费
    handoff: float
    rework: float
    compensation: float
    total: float
    per_success: float | None  # 没有成功任务时为 None
    per_task: float  # 不分成败，平均每个任务的全成本

    def as_dict(self) -> dict:
        return asdict(self)


def human_cost(outcome: str, p: Params) -> tuple[float, float, float]:
    """一个任务结束后还要付的人工钱：(接手, 返工, 赔偿)。"""
    if outcome == "resolved":
        return 0.0, 0.0, 0.0
    if outcome == "wrong_action":
        return 0.0, p.rework_cost, p.compensation
    # 正确转人工、不该转却转了、漏告知、没办成、中断：都要一位坐席再处理一次
    return p.handoff_cost, 0.0, 0.0


def cpst(rows: list[Row], p: Params = Params()) -> Breakdown:
    n = len(rows)
    n_success = sum(1 for o, _ in rows if o in SUCCESS)
    on_success = sum(c for o, c in rows if o in SUCCESS) * p.discount
    on_failure = sum(c for o, c in rows if o not in SUCCESS) * p.discount
    handoff = rework = comp = 0.0
    for outcome, _ in rows:
        h, r, c = human_cost(outcome, p)
        handoff, rework, comp = handoff + h, rework + r, comp + c
    total = on_success + on_failure + handoff + rework + comp
    return Breakdown(
        n=n,
        n_success=n_success,
        model_on_success=on_success,
        model_on_failure=on_failure,
        handoff=handoff,
        rework=rework,
        compensation=comp,
        total=total,
        per_success=(total / n_success) if n_success else None,
        per_task=(total / n) if n else 0.0,
    )


def wilson(k: int, n: int, z: float = 1.959964) -> tuple[float, float]:
    """成功率的 Wilson 95% 区间。小样本下比正态近似靠谱，不会跑出 [0, 1]。"""
    if n == 0:
        return 0.0, 1.0
    phat = k / n
    denom = 1 + z * z / n
    center = (phat + z * z / (2 * n)) / denom
    half = z * math.sqrt(phat * (1 - phat) / n + z * z / (4 * n * n)) / denom
    return max(0.0, center - half), min(1.0, center + half)


def bootstrap_ci(rows: list[Row], p: Params = Params(), n: int = 2000, seed: int = 20261214) -> tuple[float, float | None] | None:
    """CPST 的自助法 95% 区间：对任务有放回重抽样。

    重抽样里偶尔会出现“一个成功任务都没有”，那一次的 CPST 没有定义。
    这种情况超过 2.5% 时，上界如实返回 None（无上界），不硬凑一个数。
    """
    if not rows or not any(o in SUCCESS for o, _ in rows):
        return None
    rng = random.Random(seed)
    size = len(rows)
    values: list[float] = []
    undefined = 0
    for _ in range(n):
        sample = [rows[rng.randrange(size)] for _ in range(size)]
        v = cpst(sample, p).per_success
        if v is None:
            undefined += 1
        else:
            values.append(v)
    values.sort()
    # 把“无定义”当作正无穷排在最后，再取分位数
    lo = values[min(len(values) - 1, int(0.025 * n))]
    hi = None if undefined > 0.025 * n else values[min(len(values) - 1, int(0.975 * n) - 1)]
    return lo, hi


def breakeven(cheap: list[Row], rich: list[Row], p: Params = Params()) -> float | None:
    """便宜模型的成功率要达到多少，CPST 才和贵模型打平。

    把便宜模型的单任务成本看成成功率 s 的函数：
        CPST(s) = ( c + s·h_ok + (1 − s)·h_fail ) ÷ s
    其中 c 是平均每任务模型费，h_ok / h_fail 是成功 / 失败任务平均要付的人工钱。
    令它等于贵模型实测的 CPST，解出 s。大于 1 说明便宜模型怎么都追不上，返回 None。
    """
    target = cpst(rich, p).per_success
    if target is None or not cheap:
        return None
    c = sum(cost for _, cost in cheap) * p.discount / len(cheap)

    def avg_human(rows: list[Row], fallback: float) -> float:
        return sum(sum(human_cost(o, p)) for o, _ in rows) / len(rows) if rows else fallback

    h_ok = avg_human([r for r in cheap if r[0] in SUCCESS], 0.0)
    h_fail = avg_human([r for r in cheap if r[0] not in SUCCESS], p.handoff_cost)
    denom = target + h_fail - h_ok
    if denom <= 0:
        return None
    s = (c + h_fail) / denom
    return s if 0 < s <= 1 else None


def roi(per_success: float | None, human_baseline: float) -> float | None:
    """相对纯人工的回报率：每在 AI 方案上花 1 元，比纯人工省下多少元。"""
    if not per_success:
        return None
    return (human_baseline - per_success) / per_success
