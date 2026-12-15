"""一键重算：账本 + 任务记录 + 价目表 + 账单抄录 → 网站读的全部 JSON。

    uv run python -m pipeline.build

网站上出现的每一个数字都由这里产出，页面本身不含任何手填的结果。
"""

from __future__ import annotations

import json
import statistics
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .extract import WRITE_TOOLS, HANDOFF_TOOL, Events, Task, build_events
from .guard import RULES as GUARD_RULES, load_status, read_only_ids, summarize as guard_summary
from .metrics import Params, bootstrap_ci, breakeven, cpst, intercept, per_final, rates, roi, wilson
from .outcomes import LABELS, OUTCOMES, SILENT_FAILURES, SUCCESS, classify
from .prices import load_prices
from .reconcile import BillRow, by_category, category, reconcile
from .simulate import SimTask, simulate_month

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web/public/data"
BJ = timezone(timedelta(hours=8))
TOOL_TEXT_LIMIT = 1600


def r(x: float | None, nd: int = 4):
    return None if x is None else round(x, nd)


def dump(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def usage_totals(calls) -> dict:
    keys = ("prompt_cache_miss_tokens", "prompt_cache_hit_tokens", "completion_tokens", "reasoning_tokens")
    tot = {k: sum(int((c.usage or {}).get(k) or 0) for c in calls) for k in keys}
    return {"miss": tot[keys[0]], "hit": tot[keys[1]], "out": tot[keys[2]], "reasoning": tot[keys[3]]}


def task_summary(t: Task, purposes: dict[str, str]) -> dict:
    u = usage_totals(t.agent_calls)
    cost = t.cost
    return {
        "id": t.task_id,
        "outcome": classify(t),
        "reward": t.reward,
        "db_match": t.db_match,
        "termination": t.termination,
        "transferred": t.transferred,
        "writes": t.writes,
        "tool_errors": t.tool_errors,
        "calls": len(t.agent_calls),
        "tokens": u,
        "cost": r(cost.total, 5),
        "cost_list": r(cost.list_total, 5),
        "retry_cost": r(t.retry_cost, 5),
        "duration_s": round(t.duration_s),
        "purpose": purposes.get(t.task_id) or t.purpose,
        "expected": [a for a in t.expected_actions if a in WRITE_TOOLS],  # 标准答案里改动订单的操作
    }


def readable(text: str) -> str:
    """工具返回的是 ASCII 转义过的 JSON，转回可读的中文。"""
    try:
        return json.dumps(json.loads(text), ensure_ascii=False)
    except (ValueError, TypeError):
        return text


def task_detail(t: Task, purposes: dict[str, str]) -> dict:
    by_rid = {c.response_id: c for c in t.agent_calls}
    tool_names: dict[str, str] = {}
    transcript = []
    for m in t.messages:
        role = m.get("role")
        if role == "assistant":
            rid = (m.get("raw_data") or {}).get("id") if isinstance(m.get("raw_data"), dict) else None
            call = by_rid.get(rid)
            tcs = []
            for tc in m.get("tool_calls") or []:
                tool_names[tc.get("id")] = tc.get("name")
                tcs.append({"name": tc.get("name"), "args": tc.get("arguments"), "handoff": tc.get("name") == HANDOFF_TOOL})
            transcript.append({"role": "agent", "text": m.get("content") or "", "tools": tcs, "seq": call.seq if call else None})
        elif role == "user":
            transcript.append({"role": "user", "text": m.get("content") or ""})
        elif role == "tool":
            text = readable(m.get("content") or "")
            transcript.append(
                {
                    "role": "tool",
                    "name": tool_names.get(m.get("id")),
                    "text": text[:TOOL_TEXT_LIMIT],
                    "truncated": len(text) > TOOL_TEXT_LIMIT,
                    "error": str(m.get("error")).lower() == "true",
                }
            )
    calls = [
        {
            "seq": c.seq,
            "trace_id": c.trace_id,
            "response_id": c.response_id,
            "ts": c.ts_end,
            "latency_ms": c.latency_ms,
            "miss": (c.usage or {}).get("prompt_cache_miss_tokens", 0),
            "hit": (c.usage or {}).get("prompt_cache_hit_tokens", 0),
            "out": (c.usage or {}).get("completion_tokens", 0),
            "reasoning": (c.usage or {}).get("reasoning_tokens", 0),
            "cost": r(c.cost.total, 6),
            "cost_miss": r(c.cost.miss, 6),
            "cost_hit": r(c.cost.hit, 6),
            "cost_out": r(c.cost.output, 6),
            "after_tool_error": c.after_tool_error,
        }
        for c in t.agent_calls
    ]
    return {
        **task_summary(t, purposes),
        "run": t.run,
        "model": t.model,
        "started_at": t.started_at,
        "communicate_checks": t.communicate_checks,
        "sim_cost": r(t.overhead_cost.total, 5),
        "calls_detail": calls,
        "transcript": transcript,
    }


def call_kinds(t: Task) -> dict[int, str]:
    """每次调用做了什么：w 改订单（写操作）、h 转人工、r 查询、t 只回了话。

    以模型返回里带的工具调用为准。对不上任何一条回复的调用（例如超时后重发的那次）不在这里，
    由调用方记成 e。
    """
    by_rid = {c.response_id: c for c in t.agent_calls}
    kinds: dict[int, str] = {}
    for m in t.messages:
        if m.get("role") != "assistant":
            continue
        rid = (m.get("raw_data") or {}).get("id") if isinstance(m.get("raw_data"), dict) else None
        call = by_rid.get(rid)
        if call is None:
            continue
        names = [tc.get("name") for tc in m.get("tool_calls") or []]
        if any(n in WRITE_TOOLS for n in names):
            kinds[call.seq] = "w"
        elif HANDOFF_TOOL in names:
            kinds[call.seq] = "h"
        elif names:
            kinds[call.seq] = "r"
        else:
            kinds[call.seq] = "t"
    return kinds


def call_map(run: str, tasks: list[Task], purposes: dict[str, str]) -> dict:
    """全局图用的精简调用表：一个模型的全部任务，每单的每次调用（序号、实付、做了什么）。"""
    out = []
    for t in tasks:
        kinds = call_kinds(t)
        out.append(
            {
                "id": t.task_id,
                "o": classify(t),
                "p": purposes.get(t.task_id) or t.purpose,
                "x": [a for a in t.expected_actions if a in WRITE_TOOLS],  # 标准答案里本该有的写操作
                "c": [[c.seq, r(c.cost.total, 6), kinds.get(c.seq, "e")] for c in t.agent_calls],
            }
        )
    return {"run": run, "tasks": out}


def model_summary(run_cfg: dict, tasks: list[Task], params: Params, price) -> dict:
    rows = [(classify(t), t.cost.total) for t in tasks]
    n = len(rows)
    outcomes = Counter(o for o, _ in rows)
    k = sum(outcomes[o] for o in SUCCESS)
    all_calls = [c for t in tasks for c in t.agent_calls]
    u = usage_totals(all_calls)
    paid = sum(c.cost.total for c in all_calls)
    listed = sum(c.cost.list_total for c in all_calls)
    b = cpst(rows, params)
    ci = bootstrap_ci(rows, params)
    lo, hi = wilson(k, n)
    costs = sorted(c for _, c in rows)
    return {
        "run": run_cfg["run"],
        "model": run_cfg["model"],
        "name": run_cfg["name"],
        "tier": run_cfg["tier"],
        "price": {"input": price.input, "output": price.output, "cached": price.cached},
        "n": n,
        "outcomes": {o: outcomes.get(o, 0) for o in OUTCOMES},
        "n_success": k,
        "success_rate": r(k / n) if n else None,
        "success_ci": [r(lo), r(hi)],
        "tokens": u,
        "cache_hit_rate": r(u["hit"] / (u["hit"] + u["miss"])) if (u["hit"] + u["miss"]) else None,
        "calls": len(all_calls),
        "calls_per_task": r(len(all_calls) / n, 2) if n else None,
        "latency_p50_ms": int(statistics.median(c.latency_ms for c in all_calls)) if all_calls else None,
        "model_cost": {
            "paid": r(paid),
            "list": r(listed),
            "miss": r(sum(c.cost.miss for c in all_calls)),
            "hit": r(sum(c.cost.hit for c in all_calls)),
            "output": r(sum(c.cost.output for c in all_calls)),
            "retry": r(sum(t.retry_cost for t in tasks)),
            "on_failure": r(sum(c for o, c in rows if o not in SUCCESS)),
        },
        # 四种越来越接近真相的算法
        "ladder": {
            "list_per_task": r(listed / n) if n else None,  # 照价目表估：不算缓存
            "paid_per_task": r(paid / n) if n else None,  # 账单 ÷ 任务数
            "paid_per_success": r(b.model_per_success),  # 账单 ÷ Agent 成功数
            "full_per_success": r(b.total / b.n_success) if b.n_success else None,  # 全部花费 ÷ Agent 成功数（分子分母不配对，仅作对照）
            "full_per_done": r(b.per_done),  # 全部花费 ÷ 最终办成数
        },
        "task_cost_p50": r(statistics.median(costs)) if costs else None,
        "task_cost_max": r(costs[-1]) if costs else None,
        "breakdown": {key: r(val) if isinstance(val, float) else val for key, val in b.as_dict().items()},
        "cpst_ci": None if ci is None else [r(ci[0]), r(ci[1])],
        "roi": r(roi(b.per_done, params.human_baseline)),
        "sim_cost": r(sum(t.overhead_cost.total for t in tasks)),
        "rows": [[o, r(c, 5)] for o, c in rows],
    }


def main() -> int:
    cfg = json.loads((ROOT / "data/experiment.json").read_text(encoding="utf-8"))
    price_path = ROOT / cfg["prices"]
    prices = load_prices(price_path)
    price_meta = json.loads(price_path.read_text(encoding="utf-8"))
    params = Params(**{k: v["value"] for k, v in cfg["params"].items()})
    purposes_path = ROOT / "data/task-purposes-zh.json"
    purposes = json.loads(purposes_path.read_text(encoding="utf-8")) if purposes_path.exists() else {}

    ev: Events = build_events(ROOT / "data/raw/ledger", ROOT / "data/raw/runs", prices)
    tasks_by_run: dict[str, list[Task]] = {}
    for t in ev.tasks:
        tasks_by_run.setdefault(t.run, []).append(t)

    models = []
    for run_cfg in cfg["runs"]:
        tasks = sorted(tasks_by_run.get(run_cfg["run"], []), key=lambda t: int(t.task_id))
        if not tasks:
            print(f"跳过 {run_cfg['run']}：还没有任务记录", file=sys.stderr)
            continue
        models.append(model_summary(run_cfg, tasks, params, prices[run_cfg["model"]]))
        dump(OUT / f"tasks/{run_cfg['run']}.json", [task_summary(t, purposes) for t in tasks])
        for t in tasks:
            dump(OUT / f"task/{run_cfg['run']}/{t.task_id}.json", task_detail(t, purposes))
        dump(OUT / f"map/{run_cfg['run']}.json", call_map(run_cfg["run"], tasks, purposes))

    # “转人工，结果无误”在几个模型之间重合多少：这笔人工钱是不是谁来都要付
    by_task: dict[str, list[str]] = {}
    for m in models:
        for t in tasks_by_run[m["run"]]:
            by_task.setdefault(t.task_id, []).append(classify(t))
    with_handoff = [v for v in by_task.values() if "correct_handoff" in v]
    handoff_overlap = {
        "any": len(with_handoff),
        "all": sum(1 for v in with_handoff if all(o == "correct_handoff" for o in v)),
        "resolved_elsewhere": sum(1 for v in with_handoff if "resolved" in v),
    }

    # 改单前的规则校验：在实测的每一次写操作前重放（推演）
    status = load_status(ROOT / "data/env/flight-status.json")
    guard_runs = {}
    for m in models:
        tasks = sorted(tasks_by_run[m["run"]], key=lambda t: int(t.task_id))
        g = guard_summary(tasks, status)
        rows = [tuple(x) for x in m["rows"]]
        pos = {t.task_id: i for i, t in enumerate(tasks)}
        rows = intercept(rows, [pos[c["id"]] for c in g["caught"]])
        rows = [("unneeded_handoff", c) if any(pos[f["id"]] == i and o == "resolved" for f in g["false_block"]) else (o, c) for i, (o, c) in enumerate(rows)]
        g["per_done"] = r(cpst(rows, params).per_done)
        # 只查不改：要改单的都转人工
        ro = set(read_only_ids(tasks))
        ro_rows = [("correct_handoff", c) if tasks[i].task_id in ro else (o, c) for i, (o, c) in enumerate(tuple(x) for x in m["rows"])]
        g["readonly"] = sorted(ro, key=int)
        g["readonly_per_done"] = r(cpst(ro_rows, params).per_done)
        guard_runs[m["run"]] = g

    # 两两打平点：便宜的那个要做到多高的成功率
    ordered = sorted(models, key=lambda m: m["price"]["input"])
    pairs = []
    for i, cheap in enumerate(ordered):
        for rich in ordered[i + 1 :]:
            s = breakeven([tuple(x) for x in cheap["rows"]], [tuple(x) for x in rich["rows"]], params)
            pairs.append({"cheap": cheap["run"], "rich": rich["run"], "required_success_rate": r(s), "observed": cheap["success_rate"]})

    # 对账
    bill_cfg = json.loads((ROOT / cfg["bill"]).read_text(encoding="utf-8")) if (ROOT / cfg["bill"]).exists() else {"rows": []}
    bill_rows = [BillRow(b["day"], b["model"], float(b["ktokens"]), float(b["amount"])) for b in bill_cfg["rows"]]
    recon = reconcile(ev.calls, bill_rows)
    orphan_kinds = Counter()
    for c in ev.orphans:
        if category(c) == "debug":
            orphan_kinds["debug"] += 1
        elif c.http_status != 200:
            orphan_kinds[f"http_{c.http_status}"] += 1
        elif c.role == "judge":
            orphan_kinds["judge"] += 1
        else:
            orphan_kinds["unlinked"] += 1
    dump(
        OUT / "reconcile.json",
        {
            "bill": {k: v for k, v in bill_cfg.items() if k != "rows"},
            "rows": [x.as_dict() for x in recon],
            "totals": {
                "ledger_cny": r(sum(x.ledger_cny for x in recon)),
                "bill_cny": r(sum(x.bill_cny or 0 for x in recon)),
                "ledger_ktokens": r(sum(x.ledger_ktokens for x in recon)),
                "bill_ktokens": r(sum(x.bill_ktokens or 0 for x in recon)),
            },
            "by_category": by_category(ev.calls),
            "orphans": dict(orphan_kinds),
            "orphan_cny": r(sum(c.cost.total for c in ev.orphans if category(c) != "debug")),
            "failed_calls": sum(1 for c in ev.calls if c.http_status != 200),
            "total_calls": len(ev.calls),
        },
    )

    # 07 节展示的那一条原始记账记录：第 48 单里执行取消的那次调用，原样输出
    sample_trace = cfg.get("ledger_sample", "air-zh-v32-01179")
    for f in sorted((ROOT / "data/raw/ledger").glob("*.jsonl")):
        for line in f.read_text(encoding="utf-8").splitlines():
            if f'"trace_id": "{sample_trace}"' in line or f'"trace_id":"{sample_trace}"' in line:
                dump(OUT / "ledger-sample.json", {"file": f"data/raw/ledger/{f.name}", "record": json.loads(line)})
                break

    # 06 节：记账网关的实测覆盖。正式采集的调用都经过网关；早于网关的连通性测试按平台响应事后补记
    gw = {"proxied": 0, "echoed": 0, "reconstructed": 0, "not_echoed": []}
    for f in sorted((ROOT / "data/raw/ledger").glob("*.jsonl")):
        for line in f.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            x = json.loads(line)
            if x.get("source") == "reconstructed":
                gw["reconstructed"] += 1
                continue
            gw["proxied"] += 1
            if x.get("upstream_trace_id") and x.get("upstream_trace_id") == x.get("trace_id"):
                gw["echoed"] += 1
            else:
                gw["not_echoed"].append({"trace_id": x.get("trace_id"), "http_status": x.get("http_status"), "error": (x.get("error") or "")[:80]})

    # 月流水（模拟）
    month = None
    if len(models) >= 2:
        pool = {
            m["model"]: [
                SimTask(classify(t), t.token_sum("prompt_cache_miss_tokens"), t.token_sum("prompt_cache_hit_tokens"), t.token_sum("completion_tokens"))
                for t in tasks_by_run[m["run"]]
            ]
            for m in models
        }
        by_cost = sorted(models, key=lambda m: m["breakdown"]["per_done"])
        best = by_cost[0]
        # 故事线：先用标价最低的，月中换成全成本最低的；两者是同一个时，改成从全成本最高的换过来
        cheapest = ordered[0] if ordered[0]["run"] != best["run"] else by_cost[-1]
        month = simulate_month(pool, prices, cheapest["model"], best["model"], params, base_volume=cfg["simulation"]["base_volume"], seed=cfg["simulation"]["seed"])
        month["days"] = [{k: (r(v) if isinstance(v, float) else v) for k, v in d.items()} for d in month["days"]]
        dump(OUT / "month.json", month)

    dump(
        OUT / "summary.json",
        {
            "generated_at": datetime.now(BJ).isoformat(timespec="seconds"),
            "models": models,
            "breakeven": pairs,
            "handoff_overlap": handoff_overlap,
            "guard": {"rules": GUARD_RULES, "runs": guard_runs},
            "gateway": gw,
            "params": cfg["params"],
            "outcome_labels": LABELS,
            "success_outcomes": sorted(SUCCESS),
            "silent_failures": sorted(SILENT_FAILURES),
            "prices": {"source": price_meta["source"], "captured_at": price_meta["captured_at"]},
            "experiment": {k: cfg[k] for k in ("benchmark", "domain", "language", "run_date", "simulator_model", "commands")},
            "references": cfg.get("references", []),
        },
    )
    print(f"产出 {len(models)} 个模型、{sum(m['n'] for m in models)} 个任务、{len(ev.calls)} 条调用 → {OUT.relative_to(ROOT)}")
    for m in models:
        b = m["breakdown"]
        print(f"  {m['name']:<16} 成功 {m['n_success']}/{m['n']}  模型费 ¥{m['model_cost']['paid']:.2f}  办成一单 ¥{b['per_done']:.2f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
