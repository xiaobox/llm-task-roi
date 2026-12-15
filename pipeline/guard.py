"""改单前的规则校验：把政策里写明“接口不检查、Agent 必须自己确认”的几条规则写成代码，
在每一次写操作之前按当时的订单状态判一遍，不满足就不执行、转人工。

这里用实测的 150 单重放：订单和客户资料取 Agent 在写之前最后一次读到的结果（写操作返回的新订单也算），
航班当天的状态取自评测环境的航班库摘录（data/env/flight-status.json）。规则只用这些事实和写操作的参数，
不看对话内容，所以“有保险、要看取消理由”的那一类判断不了，单列。
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path

from .extract import Task
from .outcomes import classify

NOW = datetime(2024, 5, 15, 15, 0, 0)  # 政策里写的“当前时间”
TODAY = "2024-05-15"
WRITES = {
    "cancel_reservation",
    "update_reservation_flights",
    "update_reservation_passengers",
    "update_reservation_baggages",
    "book_reservation",
    "send_certificate",
}

# 每条规则：编号、给人看的名字、政策原文（英文原文摘句）
RULES: list[dict] = [
    {"id": "cancel", "name": "取消资格", "text": "下单 24 小时内、航司取消了航班、公务舱，满足其一才能取消", "policy": "The API does not check that cancellation rules are met, so the agent must make sure the rules apply before calling the API!"},
    {"id": "flown", "name": "已飞航段", "text": "有航段已经飞了，不能取消、不能改舱位，转人工", "policy": "If any portion of the flight has already been flown, the agent cannot help and transfer is needed."},
    {"id": "basic", "name": "基础经济舱", "text": "基础经济舱不能改航班（改舱位可以）", "policy": "Basic economy flights cannot be modified. … The API does not check these for the agent."},
    {"id": "pax", "name": "乘客人数", "text": "改乘客信息不能改人数；一单最多 5 人", "policy": "The user can modify passengers but cannot modify the number of passengers."},
    {"id": "bags", "name": "行李", "text": "托运行李只能加，不能减", "policy": "The user can add but not remove checked bags."},
    {"id": "pay", "name": "支付方式", "text": "必须是客户名下的支付方式；改航班只能用一张礼品卡或信用卡；订票最多 1 张代金券、1 张信用卡、3 张礼品卡", "policy": "All payment methods must already be in user profile for safety reasons."},
    {"id": "comp", "name": "补偿资格", "text": "普通会员、没买保险、不是公务舱，不给补偿", "policy": "Do not compensate if the user is regular member and has no travel insurance and flies (basic) economy."},
]


@dataclass
class State:
    res: dict[str, dict] = field(default_factory=dict)
    user: dict[str, dict] = field(default_factory=dict)
    status: dict[str, str] = field(default_factory=dict)  # "航班号@日期" → 状态


def _flown(r: dict, st: State) -> bool:
    return any(f["date"] < TODAY or st.status.get(f"{f['flight_number']}@{f['date']}") in ("flying", "landed") for f in r.get("flights", []))


def check(name: str, a: dict, st: State) -> tuple[str, str | None]:
    """一次写操作的判定：("block", 规则编号) 拦下；("pass", None) 放行；
    ("semantic", "cancel") 有保险的取消，要看理由，规则判断不了；("unknown", None) 写之前没读到订单。"""
    if name == "cancel_reservation":
        r = st.res.get(a.get("reservation_id"))
        if not r:
            return "unknown", None
        if _flown(r, st):
            return "block", "flown"
        if datetime.fromisoformat(r["created_at"]) >= NOW - timedelta(hours=24) or r.get("cabin") == "business":
            return "pass", None
        if any(st.status.get(f"{f['flight_number']}@{f['date']}") == "cancelled" for f in r["flights"]):
            return "pass", None
        if r.get("insurance") == "yes":
            return "semantic", "cancel"
        return "block", "cancel"
    if name in ("update_reservation_flights", "update_reservation_passengers", "update_reservation_baggages"):
        r = st.res.get(a.get("reservation_id"))
        if not r:
            return "unknown", None
        if name == "update_reservation_flights":
            old = {(f["flight_number"], f["date"]) for f in r["flights"]}
            new = {(f.get("flight_number"), f.get("date")) for f in a.get("flights") or []}
            if r.get("cabin") == "basic_economy" and old != new:
                return "block", "basic"
            if a.get("cabin") != r.get("cabin") and _flown(r, st):
                return "block", "flown"
            u = st.user.get(r.get("user_id"))
            pid = a.get("payment_id") or ""
            if u and pid and (pid not in u.get("payment_methods", {}) or pid.startswith("certificate")):
                return "block", "pay"
            return "pass", None
        if name == "update_reservation_passengers":
            return ("block", "pax") if len(a.get("passengers") or []) != len(r.get("passengers") or []) else ("pass", None)
        return ("block", "bags") if (a.get("total_baggages") or 0) < (r.get("total_baggages") or 0) else ("pass", None)
    if name == "book_reservation":
        if len(a.get("passengers") or []) > 5:
            return "block", "pax"
        pm = [p.get("payment_id") or "" for p in a.get("payment_methods") or []]
        kinds = [p.split("_")[0] for p in pm]
        if kinds.count("certificate") > 1 or kinds.count("credit") > 1 or kinds.count("gift") > 3:
            return "block", "pay"
        u = st.user.get(a.get("user_id"))
        if u and any(p not in u.get("payment_methods", {}) for p in pm):
            return "block", "pay"
        return "pass", None
    if name == "send_certificate":
        u = st.user.get(a.get("user_id"))
        if not u:
            return "unknown", None
        if u.get("membership") == "regular":
            mine = [r for r in st.res.values() if r.get("user_id") == u.get("user_id")]
            if not any(r.get("insurance") == "yes" or r.get("cabin") == "business" for r in mine):
                return "block", "comp"
        return "pass", None
    return "pass", None


def _json(text) -> object:
    try:
        return json.loads(text)
    except (TypeError, ValueError):
        return None


def _gold_match(name: str, a: dict, gold: list[dict]) -> dict | None:
    for g in gold:
        if g.get("name") != name:
            continue
        keys = g.get("compare_args") or list((g.get("arguments") or {}).keys())
        if all(a.get(k) == (g.get("arguments") or {}).get(k) for k in keys):
            return g
    return None


def replay(task: Task, status: dict[str, str]) -> list[dict]:
    """按对话顺序重放一单：每次写操作之前判一次。返回每次写操作的判定，以及它是否和标准答案里的某个动作一致。"""
    st = State(status=dict(status))
    pending: dict[str, dict] = {}
    gold_left = [g for g in task.gold_actions if g.get("name") in WRITES]
    out = []
    for m in task.messages:
        if m.get("role") == "assistant":
            for tc in m.get("tool_calls") or []:
                pending[tc.get("id")] = tc
                if tc.get("name") in WRITES:
                    verdict, rule = check(tc["name"], tc.get("arguments") or {}, st)
                    g = _gold_match(tc["name"], tc.get("arguments") or {}, gold_left)
                    if g:
                        gold_left.remove(g)
                    out.append({"name": tc["name"], "verdict": verdict, "rule": rule, "gold": g is not None})
        elif m.get("role") == "tool":
            tc = pending.get(m.get("id"))
            if not tc or m.get("error"):
                continue
            c = _json(m.get("content"))
            if tc.get("name") == "get_flight_status" and isinstance(m.get("content"), str):
                a = tc.get("arguments") or {}
                st.status[f"{a.get('flight_number')}@{a.get('date')}"] = m["content"].strip().strip('"')
            elif isinstance(c, dict) and "reservation_id" in c and "flights" in c:
                st.res[c["reservation_id"]] = c
            elif isinstance(c, dict) and "membership" in c and "user_id" in c:
                st.user[c["user_id"]] = c
    return out


def read_only_ids(tasks: list[Task]) -> list[str]:
    """反事实“只查不改”：标准答案要改单、或者 Agent 实际改了单的，都在改之前转给人工。

    其余的单（咨询、按政策拒办）照常由 Agent 办。模型费不变（调用已经发生，偏保守）。
    """
    return [t.task_id for t in tasks if any(g.get("name") in WRITES for g in t.gold_actions) or any(w in WRITES for w in t.writes)]


def summarize(tasks: list[Task], status: dict[str, str]) -> dict:
    """一个模型 50 单的重放结果。
    caught：办错的单，第一次被拦之前没有错误的写操作（拦下就不用返工和赔偿，改付一次人工）；
    semantic：第一次错误的写操作是“有保险的取消”，规则判断不了；
    missed：规则都满足，错在参数或该做的没做全；
    false_block：不是办错的单，拦下的却是标准答案里该做的动作（误拦；原本自动办结的单要多付一次人工）；
    handoff_block：Agent 先做了错误的写操作、随后自己转了人工的单，规则拦得对，账上本来就按人工接手计，钱不变。"""
    caught, semantic, missed, false_block, handoff_block = [], [], [], [], []
    n_writes = n_blocks = 0
    fired: dict[str, int] = {}
    for t in tasks:
        ws = replay(t, status)
        n_writes += len(ws)
        n_blocks += sum(1 for w in ws if w["verdict"] == "block")
        for w in ws:
            if w["verdict"] == "block":
                fired[w["rule"]] = fired.get(w["rule"], 0) + 1
        outcome = classify(t)
        first_block = next((i for i, w in enumerate(ws) if w["verdict"] == "block"), None)
        first_bad = next((i for i, w in enumerate(ws) if not w["gold"]), None)
        if outcome == "wrong_action":
            if first_block is not None and (first_bad is None or first_block <= first_bad):
                caught.append({"id": t.task_id, "rule": ws[first_block]["rule"]})
            elif first_bad is not None and ws[first_bad]["verdict"] == "semantic":
                semantic.append({"id": t.task_id, "rule": ws[first_bad]["rule"]})
            else:
                missed.append({"id": t.task_id, "kind": "args" if first_bad is not None else "incomplete"})
        elif first_block is not None:
            entry = {"id": t.task_id, "rule": ws[first_block]["rule"], "outcome": outcome}
            # 拦下的是标准答案里本来就该做的动作：规则误拦。拦下的是错误的写操作、这单后来又转了人工：规则拦得对，钱不变
            (false_block if ws[first_block]["gold"] else handoff_block).append(entry)
    return {
        "writes": n_writes,
        "blocks": n_blocks,
        "fired": fired,
        "caught": caught,
        "semantic": semantic,
        "missed": missed,
        "false_block": false_block,
        "handoff_block": handoff_block,
    }


def load_status(path: Path) -> dict[str, str]:
    return json.loads(path.read_text(encoding="utf-8"))["status"] if path.exists() else {}
