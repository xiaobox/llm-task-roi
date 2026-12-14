import json
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from gateway.ledger_proxy import serve, slim_usage

PRICES = Path(__file__).parent.parent / "data/prices/siliconflow-2026-12-14.json"
SECRET = "Bearer sk-test-secret-do-not-log"


class FakeUpstream(BaseHTTPRequestHandler):
    """假上游：模型名叫 limited 时返回 429，其余返回一条带 usage 的回答。"""

    seen: list[dict] = []

    def log_message(self, *_):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        FakeUpstream.seen.append({"auth": self.headers.get("Authorization"), "trace": self.headers.get("X-Trace-Id"), "path": self.path})
        if body["model"] == "limited":
            payload, status = b'{"code":50603,"message":"rate limited"}', 429
        else:
            payload, status = json.dumps(
                {
                    "id": "resp-1",
                    "choices": [{"message": {"role": "assistant", "content": "ok"}}],
                    "usage": {
                        "prompt_tokens": 1_000_000,
                        "completion_tokens": 1_000_000,
                        "total_tokens": 2_000_000,
                        "prompt_cache_hit_tokens": 0,
                        "prompt_cache_miss_tokens": 1_000_000,
                        "completion_tokens_details": {"reasoning_tokens": 7},
                    },
                }
            ).encode(), 200
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("x-siliconcloud-trace-id", self.headers.get("X-Trace-Id") or "")
        self.end_headers()
        self.wfile.write(payload)


@pytest.fixture
def stack(tmp_path):
    FakeUpstream.seen = []
    up = ThreadingHTTPServer(("127.0.0.1", 0), FakeUpstream)
    threading.Thread(target=up.serve_forever, daemon=True).start()

    def start(budget=40.0):
        px = serve(0, tmp_path, PRICES, budget, f"http://127.0.0.1:{up.server_port}")
        threading.Thread(target=px.serve_forever, daemon=True).start()
        return px

    servers = []

    def factory(budget=40.0):
        px = start(budget)
        servers.append(px)
        return px, tmp_path

    yield factory
    for s in servers:
        s.shutdown()
    up.shutdown()


def post(px, path, model):
    req = urllib.request.Request(
        f"http://127.0.0.1:{px.server_port}{path}",
        data=json.dumps({"model": model, "messages": [{"role": "user", "content": "hi"}], "tools": [{}]}).encode(),
        headers={"Authorization": SECRET, "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def rows(directory, run):
    return [json.loads(x) for x in (directory / f"{run}.jsonl").read_text(encoding="utf-8").splitlines()]


def test_success_is_recorded_with_full_usage(stack):
    px, d = stack()
    status, body = post(px, "/agent/run-a/v1/chat/completions", "deepseek-ai/DeepSeek-V3.2")
    assert status == 200 and body["id"] == "resp-1"
    (row,) = rows(d, "run-a")
    assert row["role"] == "agent" and row["http_status"] == 200 and row["response_id"] == "resp-1"
    assert row["usage"]["prompt_cache_miss_tokens"] == 1_000_000 and row["usage"]["reasoning_tokens"] == 7
    assert row["n_messages"] == 1 and row["n_tools"] == 1
    assert row["trace_id"] == "run-a-00001" == row["upstream_trace_id"]
    assert FakeUpstream.seen[0]["path"] == "/v1/chat/completions"


def test_rate_limited_call_is_recorded_with_zero_usage(stack):
    px, d = stack()
    status, _ = post(px, "/agent/run-b/v1/chat/completions", "limited")
    assert status == 429
    (row,) = rows(d, "run-b")
    assert row["http_status"] == 429 and row["usage"] is None and row["response_id"] is None
    assert "rate limited" in row["error"]


def test_secret_is_forwarded_but_never_written(stack):
    px, d = stack()
    post(px, "/user/run-c/v1/chat/completions", "deepseek-ai/DeepSeek-V3.2")
    assert FakeUpstream.seen[0]["auth"] == SECRET
    assert "sk-test-secret" not in (d / "run-c.jsonl").read_text(encoding="utf-8")


def test_budget_gate_returns_402_and_stops_forwarding(stack):
    px, d = stack(budget=5.0)  # 一次调用 = 4 + 6 = ¥10，第一次放行后即超限
    assert post(px, "/agent/run-d/v1/chat/completions", "deepseek-ai/DeepSeek-V3.2")[0] == 200
    assert post(px, "/agent/run-d/v1/chat/completions", "deepseek-ai/DeepSeek-V3.2")[0] == 402
    assert len(FakeUpstream.seen) == 1 and len(rows(d, "run-d")) == 1


def test_restart_continues_sequence_and_spend(stack):
    px, d = stack()
    post(px, "/agent/run-e/v1/chat/completions", "deepseek-ai/DeepSeek-V3.2")
    px2, _ = stack()
    assert px2.ledger.spent == pytest.approx(10.0)
    post(px2, "/agent/run-e/v1/chat/completions", "deepseek-ai/DeepSeek-V3.2")
    assert [r["seq"] for r in rows(d, "run-e")] == [1, 2]


def test_slim_usage_falls_back_to_details():
    u = slim_usage({"prompt_tokens": 100, "completion_tokens": 5, "prompt_tokens_details": {"cached_tokens": 30}})
    assert u["prompt_cache_hit_tokens"] == 30 and u["prompt_cache_miss_tokens"] == 70
