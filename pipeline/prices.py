"""价目表与单次调用计价。

硅基流动对话模型按 token 计费，一次调用的输入分成两段：
缓存未命中的按输入价，缓存命中的按缓存价；输出按输出价。
单位：元 / 百万 token。
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

MILLION = 1_000_000


@dataclass(frozen=True)
class Price:
    model: str
    input: float
    output: float
    cached: float | None  # None：价目页没有列缓存价，命中部分按输入价计

    @property
    def cached_or_input(self) -> float:
        return self.input if self.cached is None else self.cached


@dataclass(frozen=True)
class CallCost:
    miss: float  # 未命中输入
    hit: float  # 缓存命中输入
    output: float
    total: float  # 实付（含折扣）
    list_total: float  # 不算缓存、不算折扣的标价成本

    def __add__(self, other: "CallCost") -> "CallCost":
        return CallCost(
            self.miss + other.miss,
            self.hit + other.hit,
            self.output + other.output,
            self.total + other.total,
            self.list_total + other.list_total,
        )


ZERO_COST = CallCost(0.0, 0.0, 0.0, 0.0, 0.0)


def load_prices(path: str | Path) -> dict[str, Price]:
    raw = json.loads(Path(path).read_text(encoding="utf-8"))
    return {
        name: Price(name, float(p["input"]), float(p["output"]), None if p.get("cached") is None else float(p["cached"]))
        for name, p in raw["models"].items()
    }


def split_prompt(usage: dict) -> tuple[int, int]:
    """返回（未命中输入, 缓存命中输入）。

    平台同时给了 prompt_cache_hit_tokens / prompt_cache_miss_tokens 和
    prompt_tokens_details.cached_tokens；优先用前者，缺失时回退。
    """
    prompt = int(usage.get("prompt_tokens") or 0)
    hit = usage.get("prompt_cache_hit_tokens")
    if hit is None:
        hit = (usage.get("prompt_tokens_details") or {}).get("cached_tokens")
    hit = min(int(hit or 0), prompt)
    miss = usage.get("prompt_cache_miss_tokens")
    miss = prompt - hit if miss is None else int(miss)
    return miss, hit


def call_cost(usage: dict | None, price: Price, discount: float = 1.0) -> CallCost:
    """一次调用的成本。usage 为空（请求失败）时成本为零。"""
    if not usage:
        return ZERO_COST
    miss, hit = split_prompt(usage)
    out = int(usage.get("completion_tokens") or 0)
    c_miss = miss * price.input / MILLION
    c_hit = hit * price.cached_or_input / MILLION
    c_out = out * price.output / MILLION
    list_total = ((miss + hit) * price.input + out * price.output) / MILLION
    return CallCost(
        miss=c_miss * discount,
        hit=c_hit * discount,
        output=c_out * discount,
        total=(c_miss + c_hit + c_out) * discount,
        list_total=list_total,
    )
