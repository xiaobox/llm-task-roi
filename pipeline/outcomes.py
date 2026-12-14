"""把一个任务判成六种结果之一。

判定只用业务侧能客观观察到的事实：评测给的终态核对结果、会话怎么结束的、
有没有转人工、有没有真的改过订单。顺序即优先级。
"""

from __future__ import annotations

from typing import Literal

from .extract import NORMAL_STOPS, Task

Outcome = Literal["resolved", "correct_handoff", "unneeded_handoff", "wrong_action", "not_done", "aborted"]

OUTCOMES: tuple[Outcome, ...] = ("resolved", "correct_handoff", "unneeded_handoff", "wrong_action", "not_done", "aborted")
SUCCESS: frozenset[str] = frozenset({"resolved", "correct_handoff"})
SILENT_FAILURES: frozenset[str] = frozenset({"wrong_action", "not_done"})

LABELS: dict[str, str] = {
    "resolved": "办对",
    "correct_handoff": "正确转人工",
    "unneeded_handoff": "不该转却转了",
    "wrong_action": "办错还以为办成",
    "not_done": "没办成还以为办成",
    "aborted": "中断",
}


def classify(task: Task) -> Outcome:
    if task.termination not in NORMAL_STOPS:
        return "aborted"
    passed = task.reward >= 1.0
    if passed:
        return "correct_handoff" if task.transferred else "resolved"
    if task.transferred:
        return "unneeded_handoff"
    return "wrong_action" if task.writes else "not_done"


def is_success(outcome: str) -> bool:
    return outcome in SUCCESS
