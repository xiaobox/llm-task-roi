"""账本对后台账单。

平台后台“费用明细”的最细粒度是 天 × API Key × 模型（用量单位 K tokens）。
这里把账本按同样的粒度汇总后逐行相减。对不上的差额原样保留，不做任何抹平。
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import asdict, dataclass

from .extract import Call


@dataclass(frozen=True)
class BillRow:
    day: str
    model: str
    ktokens: float
    amount: float


@dataclass(frozen=True)
class ReconRow:
    day: str
    model: str
    ledger_calls: int
    ledger_ktokens: float
    bill_ktokens: float | None  # None：账单里没有这一行
    ledger_cny: float
    bill_cny: float | None
    diff_ktokens: float
    diff_cny: float

    def as_dict(self) -> dict:
        return asdict(self)


def category(call: Call) -> str:
    """一笔调用算谁的账：agent 计入任务成本，其余都是实验开销。"""
    if call.role == "debug" or call.run.startswith(("smoke", "prelude", "debug")):
        return "debug"
    return call.role


def reconcile(calls: list[Call], bill_rows: list[BillRow]) -> list[ReconRow]:
    ledger: dict[tuple[str, str], list[float]] = defaultdict(lambda: [0, 0.0, 0.0])
    for c in calls:
        if not c.usage:
            continue
        agg = ledger[(c.day, c.model)]
        agg[0] += 1
        agg[1] += c.tokens / 1000
        agg[2] += c.cost.total
    bill = {(b.day, b.model): b for b in bill_rows}
    rows = []
    for key in sorted(set(ledger) | set(bill)):
        n, kt, cny = ledger.get(key, [0, 0.0, 0.0])
        b = bill.get(key)
        rows.append(
            ReconRow(
                day=key[0],
                model=key[1],
                ledger_calls=int(n),
                ledger_ktokens=round(kt, 4),
                bill_ktokens=None if b is None else b.ktokens,
                ledger_cny=round(cny, 4),
                bill_cny=None if b is None else b.amount,
                diff_ktokens=round(kt - (b.ktokens if b else 0.0), 4),
                diff_cny=round(cny - (b.amount if b else 0.0), 4),
            )
        )
    return rows


def by_category(calls: list[Call]) -> dict[str, dict]:
    out: dict[str, dict] = defaultdict(lambda: {"calls": 0, "failed_calls": 0, "ktokens": 0.0, "cny": 0.0})
    for c in calls:
        agg = out[category(c)]
        agg["calls"] += 1
        agg["failed_calls"] += 0 if c.usage else 1
        agg["ktokens"] += c.tokens / 1000
        agg["cny"] += c.cost.total
    return {k: {**v, "ktokens": round(v["ktokens"], 4), "cny": round(v["cny"], 4)} for k, v in out.items()}
