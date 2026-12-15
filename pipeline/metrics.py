"""办成一单的全成本，及其周边指标。

    办成一单的全成本 = ( 全部任务的模型费 × 折扣 + 人工接手 + 返工 + 赔偿 ) ÷ 最终办成的任务数

分子分母要配对：分子里算了谁的钱，分母里就得算谁办成的单。

- 分子只有模型费时，分母是 Agent 自己办成的单数（model_per_success）。
- 分子加上了人工接手、返工、赔偿，这些钱把 Agent 没办成的单也办完了，
  分母就得是“最终办成的单数”，不管最后是谁办成的（per_done）。

把全部花费除以 Agent 的成功数是常见的错配：人工把失败的单办完的钱进了分子，
这些单却不进分母，会把成本高估，极端情况下还会把两个方案的排序排反。

本场景假设 Agent 没办成的单最终都由人工办成，所以“最终办成的任务数”等于任务总数。
没有人工兜底的场景（失败的任务直接丢弃）里，人工项为零，分母退化成 Agent 的成功数，
公式不变。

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
    handoff_cost: float = 10.0  # 人工坐席接手一单（元）
    rework_cost: float = 20.0  # 办错后返工的人工成本（元）
    compensation: float = 50.0  # 办错后的平均赔偿（元）
    discount: float = 1.0  # 企业折扣系数，1 = 无折扣
    human_baseline: float = 10.0  # 纯人工办成一单（元）


@dataclass(frozen=True)
class Breakdown:
    n: int  # 任务数；本场景里也是最终办成的任务数
    n_success: int  # Agent 做对了的任务数（办对，或正确地转给了人工）
    model_on_success: float  # 成功任务自己的模型费
    model_on_failure: float  # 失败任务烧掉的模型费
    handoff_planned: float  # 按规则本来就该转人工的单，人工办理的钱
    handoff_failure: float  # Agent 没办成之后，人工接手的钱
    rework: float
    compensation: float
    total: float
    per_done: float | None  # 办成一单的全成本；没有任务时为 None
    model_per_success: float | None  # 模型费 ÷ Agent 成功数；没有成功任务时为 None

    def as_dict(self) -> dict:
        return asdict(self)


def human_cost(outcome: str, p: Params) -> tuple[float, float, float, float]:
    """一个任务结束后还要付的人工钱：(规则内转人工, 失败后接手, 返工, 赔偿)。"""
    if outcome == "resolved":
        return 0.0, 0.0, 0.0, 0.0
    if outcome == "correct_handoff":
        return p.handoff_cost, 0.0, 0.0, 0.0
    if outcome == "wrong_action":
        return 0.0, 0.0, p.rework_cost, p.compensation
    # 不该转却转了、告知有误、没办成、中断：都要一位坐席再处理一次
    return 0.0, p.handoff_cost, 0.0, 0.0


def cpst(rows: list[Row], p: Params = Params()) -> Breakdown:
    n = len(rows)
    n_success = sum(1 for o, _ in rows if o in SUCCESS)
    on_success = sum(c for o, c in rows if o in SUCCESS) * p.discount
    on_failure = sum(c for o, c in rows if o not in SUCCESS) * p.discount
    planned = failed = rework = comp = 0.0
    for outcome, _ in rows:
        hp, hf, r, c = human_cost(outcome, p)
        planned, failed, rework, comp = planned + hp, failed + hf, rework + r, comp + c
    total = on_success + on_failure + planned + failed + rework + comp
    return Breakdown(
        n=n,
        n_success=n_success,
        model_on_success=on_success,
        model_on_failure=on_failure,
        handoff_planned=planned,
        handoff_failure=failed,
        rework=rework,
        compensation=comp,
        total=total,
        per_done=(total / n) if n else None,
        model_per_success=((on_success + on_failure) / n_success) if n_success else None,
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


def bootstrap_ci(rows: list[Row], p: Params = Params(), n: int = 2000, seed: int = 20261214) -> tuple[float, float] | None:
    """办成一单全成本的自助法 95% 区间：对任务有放回重抽样。"""
    if not rows:
        return None
    rng = random.Random(seed)
    size = len(rows)
    values = sorted(cpst([rows[rng.randrange(size)] for _ in range(size)], p).per_done for _ in range(n))
    return values[int(0.025 * n)], values[int(0.975 * n) - 1]


def split_human(rows: list[Row], p: Params) -> tuple[float, float, float]:
    """(平均每任务模型费, 成功任务的平均人工钱, 失败任务的平均人工钱)。"""
    c = sum(cost for _, cost in rows) * p.discount / len(rows)

    def avg(part: list[Row], fallback: float) -> float:
        return sum(sum(human_cost(o, p)) for o, _ in part) / len(part) if part else fallback

    h_ok = avg([r for r in rows if r[0] in SUCCESS], 0.0)
    h_fail = avg([r for r in rows if r[0] not in SUCCESS], p.handoff_cost)
    return c, h_ok, h_fail


def breakeven(cheap: list[Row], rich: list[Row], p: Params = Params()) -> float | None:
    """便宜模型的成功率要达到多少，办成一单的全成本才和贵模型打平。

    把便宜模型的全成本看成成功率 s 的函数（失败类型的比例不变）：
        f(s) = c + s·h_ok + (1 − s)·h_fail
    其中 c 是平均每任务模型费，h_ok / h_fail 是成功 / 失败任务平均要付的人工钱。
    令它等于贵模型实测的全成本，解出 s。
    返回 0 表示便宜模型怎样都更省；返回 None 表示到 100% 也追不上。
    """
    target = cpst(rich, p).per_done
    if target is None or not cheap:
        return None
    c, h_ok, h_fail = split_human(cheap, p)
    if c + h_ok > target:
        return None  # 成功率 100% 时仍然更贵
    if h_fail <= h_ok:
        return 0.0  # 失败不比成功更花钱，成功率不起作用
    return max(0.0, (c + h_fail - target) / (h_fail - h_ok))


def roi(per_done: float | None, human_baseline: float) -> float | None:
    """相对纯人工的回报率：每在这套方案上花 1 元，比纯人工省下多少元。"""
    if not per_done:
        return None
    return (human_baseline - per_done) / per_done


def rates(rows: list[Row], unresolved: int = 0) -> dict[str, float | None]:
    """三个成功率，分母都是任务总数，回答的是三个不同的问题。

    - pass_rate  模型评测通过率：Agent 按规则把事办对，包括该转人工时正确地转了。给研发看。
    - auto_rate  自动解决率：全程没有人工介入就办对的。决定省下多少坐席工时。
    - final_rate 最终业务成功率：经过人工接手、返工之后，业务上最终办成的。给业务和财务看。

    unresolved 是人工接手后仍没办成的单数。本场景假设人工全部兜底，取 0：这是假设，不是测出来的。
    """
    n = len(rows)
    if not n:
        return {"pass_rate": None, "auto_rate": None, "final_rate": None}
    return {
        "pass_rate": sum(1 for o, _ in rows if o in SUCCESS) / n,
        "auto_rate": sum(1 for o, _ in rows if o == "resolved") / n,
        "final_rate": (n - unresolved) / n,
    }


def per_final(b: Breakdown, unresolved: int = 0) -> float | None:
    """每成功完成一单的成本，分母只算最终办成的单。

    没办成的单，钱照样花了（留在分子里），只是不进分母。unresolved = 0 时等于 per_done。
    同一项业务任务无论重试、转手多少次，在分母里只算一次。
    """
    done = b.n - unresolved
    return b.total / done if done > 0 else None


def intercept(rows: list[Row], indices: list[int]) -> list[Row]:
    """反事实：把指定的“办错”单改成在写操作前被拦下、转给人工。

    模型费不变（调用已经发生），返工和赔偿换成一次人工接手。拦截机制本身的成本不在这里，需另计。
    """
    picked = set(indices)
    return [("correct_handoff", c) if i in picked and o == "wrong_action" else (o, c) for i, (o, c) in enumerate(rows)]

