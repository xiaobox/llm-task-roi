"""用一份手工拼的小账本和小任务记录，检查“连得上、不丢账、判得对”。"""

import gzip
import json
from pathlib import Path

import pytest

from pipeline.extract import build_events
from pipeline.outcomes import classify
from pipeline.prices import load_prices

PRICES = load_prices(Path(__file__).parent.parent / "data/prices/siliconflow-2026-12-14.json")
AGENT, SIM = "deepseek-ai/DeepSeek-V3.2", "Pro/deepseek-ai/DeepSeek-V3.2"


def ledger_row(seq, role, model, rid, status=200, miss=1000, hit=0, out=100):
    usage = None if status != 200 else {"prompt_tokens": miss + hit, "completion_tokens": out, "total_tokens": miss + hit + out, "prompt_cache_hit_tokens": hit, "prompt_cache_miss_tokens": miss, "reasoning_tokens": 0}
    return {"ts_start": f"2026-12-14T20:00:{seq:02d}.000+08:00", "ts_end": f"2026-12-14T20:00:{seq:02d}.500+08:00", "latency_ms": 500, "role": role, "run": "r1", "seq": seq, "model": model, "http_status": status, "response_id": rid, "trace_id": f"r1-{seq:05d}", "usage": usage, "error": None if status == 200 else "rate limited"}


def assistant(rid, tool=None, tool_id=None, content="好的"):
    return {"role": "assistant", "content": content, "raw_data": {"id": rid}, "tool_calls": [{"id": tool_id, "name": tool, "arguments": {}}] if tool else None}


def tool_result(tool_id, error=False):
    return {"role": "tool", "id": tool_id, "content": "{}", "error": error}


def user(rid):
    return {"role": "user", "content": "你好", "raw_data": {"id": rid}}


def sim(task_id, messages, reward, termination="user_stop", db_match=None):
    db = reward == 1.0 if db_match is None else db_match
    return {"task_id": task_id, "trial": 0, "messages": messages, "termination_reason": termination, "duration": 10, "start_time": "2026-12-14T20:00:00", "reward_info": {"reward": reward, "db_check": {"db_match": db}, "communicate_checks": []}}


@pytest.fixture
def events(tmp_path):
    ledger, runs = tmp_path / "ledger", tmp_path / "runs"
    ledger.mkdir(), runs.mkdir()
    rows = [
        ledger_row(1, "user", SIM, "u1"),
        ledger_row(2, "agent", AGENT, "a1", miss=2000, hit=8000, out=100),
        ledger_row(3, "agent", AGENT, None, status=429),  # 被限流，随后重试成功
        ledger_row(4, "agent", AGENT, "a2"),
        ledger_row(5, "agent", AGENT, "a3"),
        ledger_row(6, "agent", AGENT, "a4"),
        ledger_row(7, "agent", AGENT, "a5"),
        ledger_row(8, "agent", AGENT, "a6"),
        ledger_row(9, "agent", AGENT, "a7"),
        ledger_row(10, "agent", AGENT, "ghost"),  # 任务被框架重跑，旧的一次不在结果里
        ledger_row(11, "judge", SIM, "j1"),
        ledger_row(12, "agent", AGENT, "a8"),
        ledger_row(13, "agent", AGENT, "a9"),
    ]
    (ledger / "r1.jsonl").write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in rows), encoding="utf-8")
    data = {
        "info": {"agent_info": {"llm": f"openai/{AGENT}"}},
        "tasks": [{"id": str(i), "description": {"purpose": f"p{i}"}, "evaluation_criteria": {"actions": []}} for i in range(7)],
        "simulations": [
            sim("0", [user("u1"), assistant("a1", "get_reservation_details", "t1"), tool_result("t1"), assistant("a2", "cancel_reservation", "t2"), tool_result("t2")], 1.0),
            sim("1", [assistant("a3", "transfer_to_human_agents", "t3"), tool_result("t3")], 1.0),
            sim("2", [assistant("a4", "transfer_to_human_agents", "t4"), tool_result("t4")], 0.0),
            sim("3", [assistant("a5", "book_reservation", "t5"), tool_result("t5", error=True), assistant("a6", "book_reservation", "t6"), tool_result("t6")], 0.0),
            sim("4", [assistant("a7", "cancel_reservation", "t7"), tool_result("t7", error=True)], 0.0),
            sim("5", [assistant("a8")], 1.0, termination="max_steps"),
            # 订单改对了，但裁判判定漏说了该告知的信息
            sim("6", [assistant("a9", "cancel_reservation", "t9"), tool_result("t9")], 0.0, db_match=True),
        ],
    }
    with gzip.open(runs / "r1.json.gz", "wt", encoding="utf-8") as fh:
        json.dump(data, fh)
    return build_events(ledger, runs, PRICES)


def test_calls_are_attached_to_tasks_by_response_id(events):
    t0 = events.tasks[0]
    assert [c.response_id for c in t0.agent_calls] == ["a1", "a2"]
    assert [c.response_id for c in t0.user_calls] == ["u1"]
    assert t0.model == AGENT and t0.purpose == "p0"
    # a1：未命中 2000、命中 8000、输出 100 → 0.008 + 0.0032 + 0.0006
    assert t0.agent_calls[0].cost.total == pytest.approx(0.0118)


def test_unmatched_ledger_rows_become_orphans_and_keep_their_money(events):
    orphan_ids = {(c.role, c.response_id, c.http_status) for c in events.orphans}
    assert orphan_ids == {("agent", None, 429), ("agent", "ghost", 200), ("judge", "j1", 200)}
    rate_limited = next(c for c in events.orphans if c.http_status == 429)
    assert rate_limited.cost.total == 0 and rate_limited.usage is None
    ghost = next(c for c in events.orphans if c.response_id == "ghost")
    assert ghost.cost.total > 0
    # 账一分不少：任务内调用 + 未关联调用 = 账本全量
    attached = sum(c.cost.total for t in events.tasks for c in t.agent_calls + t.user_calls)
    assert attached + sum(c.cost.total for c in events.orphans) == pytest.approx(sum(c.cost.total for c in events.calls))


def test_outcomes_cover_all_seven_cases(events):
    got = {t.task_id: classify(t) for t in events.tasks}
    assert got == {"0": "resolved", "1": "correct_handoff", "2": "unneeded_handoff", "3": "wrong_action", "4": "not_done", "5": "aborted", "6": "info_gap"}


def test_writes_only_count_when_the_tool_succeeded(events):
    by_id = {t.task_id: t for t in events.tasks}
    assert by_id["3"].writes == ["book_reservation"] and by_id["3"].tool_errors == 1
    assert by_id["4"].writes == [] and by_id["4"].tool_errors == 1


def test_call_after_tool_error_is_flagged_as_in_conversation_retry(events):
    t3 = next(t for t in events.tasks if t.task_id == "3")
    assert [c.after_tool_error for c in t3.agent_calls] == [False, True]
    assert t3.retry_cost == pytest.approx(t3.agent_calls[1].cost.total)


def test_language_pack_suffix_is_stripped_from_task_ids():
    from pipeline.extract import canonical_task_id

    assert canonical_task_id("12_zh_identity") == "12"
    assert canonical_task_id("7") == "7"
    assert canonical_task_id("custom-task") == "custom-task"


def test_unknown_model_in_ledger_fails_loudly(tmp_path):
    (tmp_path / "l").mkdir(), (tmp_path / "r").mkdir()
    (tmp_path / "l/x.jsonl").write_text(json.dumps(ledger_row(1, "agent", "no/such-model", "z")), encoding="utf-8")
    with pytest.raises(KeyError, match="no/such-model"):
        build_events(tmp_path / "l", tmp_path / "r", PRICES)
