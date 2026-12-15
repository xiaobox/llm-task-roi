"""把两份互相独立的记录连起来：

- 网关账本（gateway/ledger_proxy.py 写的 jsonl）：每个 HTTP 请求花了多少 token，是谁发的。
- 业务侧的任务记录（这里是 τ-bench 的 results.json）：每个任务发生了什么、办没办成。

连接键是平台返回的 response_id。连不上的账本行不会被丢掉，进入 orphans，
在对账时照样计钱（被限流的请求、任务级重跑、裁判调用都在这里）。
"""

from __future__ import annotations

import gzip
import json
from dataclasses import dataclass, field
from pathlib import Path

from .prices import ZERO_COST, CallCost, Price, call_cost

WRITE_TOOLS = frozenset(
    {
        "book_reservation",
        "cancel_reservation",
        "update_reservation_flights",
        "update_reservation_baggages",
        "update_reservation_passengers",
        "send_certificate",
    }
)
HANDOFF_TOOL = "transfer_to_human_agents"
NORMAL_STOPS = frozenset({"user_stop", "agent_stop"})


@dataclass
class Call:
    run: str
    role: str  # agent | user | judge | debug
    seq: int
    model: str
    ts_start: str
    ts_end: str
    latency_ms: int
    http_status: int
    response_id: str | None
    trace_id: str
    usage: dict | None
    cost: CallCost
    error: str | None = None
    task_id: str | None = None
    after_tool_error: bool = False  # 这次调用是在工具报错之后发起的（对话内返工）
    source: str = "ledger"

    @property
    def day(self) -> str:
        return (self.ts_end or self.ts_start)[:10]

    @property
    def tokens(self) -> int:
        u = self.usage or {}
        return int(u.get("prompt_tokens") or 0) + int(u.get("completion_tokens") or 0)


@dataclass
class Task:
    run: str
    model: str  # agent 模型
    task_id: str
    trial: int
    reward: float
    db_match: bool | None
    communicate_checks: list
    termination: str
    duration_s: float
    started_at: str
    purpose: str
    expected_actions: list[str]
    messages: list[dict]
    agent_calls: list[Call] = field(default_factory=list)
    user_calls: list[Call] = field(default_factory=list)
    transferred: bool = False
    writes: list[str] = field(default_factory=list)  # 成功执行的写操作
    tool_errors: int = 0
    gold_actions: list[dict] = field(default_factory=list)  # 标准答案的动作，含参数（规则校验重放用）

    @property
    def cost(self) -> CallCost:
        return sum((c.cost for c in self.agent_calls), ZERO_COST)

    @property
    def overhead_cost(self) -> CallCost:
        """用户模拟器的花费：实验开销，生产环境里不存在。"""
        return sum((c.cost for c in self.user_calls), ZERO_COST)

    @property
    def retry_cost(self) -> float:
        return sum(c.cost.total for c in self.agent_calls if c.after_tool_error)

    def token_sum(self, key: str) -> int:
        return sum(int((c.usage or {}).get(key) or 0) for c in self.agent_calls)


@dataclass
class Events:
    calls: list[Call]
    tasks: list[Task]
    orphans: list[Call]  # 账本里有、任务记录里连不上的调用


def canonical_task_id(raw: str) -> str:
    """语言包会给任务 ID 加后缀（如 12_zh_identity），统一取前面的编号。"""
    head = str(raw).split("_", 1)[0]
    return head if head.isdigit() else str(raw)


def strip_provider(model: str) -> str:
    return model.split("/", 1)[1] if model.startswith("openai/") else model


def read_ledger(ledger_dir: Path, prices: dict[str, Price]) -> list[Call]:
    calls: list[Call] = []
    for f in sorted(Path(ledger_dir).glob("*.jsonl")):
        for line in f.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            r = json.loads(line)
            price = prices.get(r.get("model") or "")
            usage = r.get("usage") if r.get("http_status") == 200 else None
            if usage and price is None:
                raise KeyError(f"价目表里没有模型 {r.get('model')!r}（账本 {f.name} 第 {r.get('seq')} 行）")
            calls.append(
                Call(
                    run=r["run"],
                    role=r["role"],
                    seq=int(r.get("seq") or 0),
                    model=r.get("model") or "",
                    ts_start=r.get("ts_start") or "",
                    ts_end=r.get("ts_end") or r.get("ts_start") or "",
                    latency_ms=int(r.get("latency_ms") or 0),
                    http_status=int(r.get("http_status") or 0),
                    response_id=r.get("response_id"),
                    trace_id=r.get("trace_id") or "",
                    usage=usage,
                    cost=call_cost(usage, price) if price else ZERO_COST,
                    error=r.get("error"),
                    source=r.get("source") or "ledger",
                )
            )
    return calls


def load_run(path: Path) -> dict:
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8") as fh:
        return json.load(fh)


def run_name(path: Path) -> str:
    name = path.name
    for suffix in (".json.gz", ".json"):
        if name.endswith(suffix):
            return name[: -len(suffix)]
    return path.stem


def build_events(ledger_dir: Path, runs_dir: Path, prices: dict[str, Price]) -> Events:
    calls = read_ledger(ledger_dir, prices)
    by_response = {c.response_id: c for c in calls if c.response_id}
    tasks: list[Task] = []

    for path in sorted(p for p in Path(runs_dir).iterdir() if p.name.endswith((".json", ".json.gz"))):
        run = run_name(path)
        data = load_run(path)
        task_defs = {str(t["id"]): t for t in data.get("tasks", [])}
        agent_model = strip_provider(data["info"]["agent_info"]["llm"])
        for sim in data["simulations"]:
            tdef = task_defs.get(str(sim["task_id"]), {})
            ri = sim.get("reward_info") or {}
            task = Task(
                run=run,
                model=agent_model,
                task_id=canonical_task_id(sim["task_id"]),
                trial=int(sim.get("trial") or 0),
                reward=float(ri.get("reward") or 0.0),
                db_match=(ri.get("db_check") or {}).get("db_match"),
                communicate_checks=ri.get("communicate_checks") or [],
                termination=str(sim.get("termination_reason") or ""),
                duration_s=float(sim.get("duration") or 0.0),
                started_at=str(sim.get("start_time") or ""),
                purpose=((tdef.get("description") or {}).get("purpose") or ""),
                expected_actions=[a["name"] for a in ((tdef.get("evaluation_criteria") or {}).get("actions") or [])],
                messages=sim.get("messages") or [],
                gold_actions=list((tdef.get("evaluation_criteria") or {}).get("actions") or []),
            )
            pending_error = False
            pending_writes: dict[str, str] = {}
            for msg in task.messages:
                role = msg.get("role")
                rid = (msg.get("raw_data") or {}).get("id") if isinstance(msg.get("raw_data"), dict) else None
                if role == "tool":
                    is_error = str(msg.get("error")).lower() == "true"
                    if is_error:
                        task.tool_errors += 1
                        pending_error = True
                    name = pending_writes.pop(msg.get("id"), None)
                    if name and not is_error:
                        task.writes.append(name)
                    continue
                call = by_response.get(rid) if rid else None
                if role == "assistant":
                    for tc in msg.get("tool_calls") or []:
                        if tc.get("name") == HANDOFF_TOOL:
                            task.transferred = True
                        if tc.get("name") in WRITE_TOOLS:
                            pending_writes[tc.get("id")] = tc["name"]
                    if call:
                        call.task_id, call.after_tool_error = task.task_id, pending_error
                        task.agent_calls.append(call)
                    pending_error = False
                elif role == "user" and call:
                    call.task_id = task.task_id
                    task.user_calls.append(call)
            task.agent_calls.sort(key=lambda c: c.seq)
            tasks.append(task)

    orphans = [c for c in calls if c.task_id is None]
    return Events(calls=calls, tasks=tasks, orphans=orphans)
