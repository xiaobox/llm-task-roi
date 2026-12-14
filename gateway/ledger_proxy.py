"""记账转发（最小网关账本）。

业务方把模型请求发到本机：
    http://127.0.0.1:8787/{role}/{run}/v1/chat/completions
转发层原样转给上游（默认硅基流动），并为每一个 HTTP 请求落一行账本，
无论它成功、被限流还是超时。账本是“花了多少钱”的唯一事实来源，
之后用 response_id 和业务侧的任务记录连起来。

设计要点：
- 只记元数据和用量，不记请求正文，不记密钥。
- 每个请求由转发层生成 X-Trace-Id（平台会在响应头 x-siliconcloud-trace-id 里回显），
  客户侧和平台侧因此有同一个可检索的键。
- 带预算闸门：累计实付超过上限后直接返回 402，不再转发。

只依赖标准库。
"""

from __future__ import annotations

import argparse
import json
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from pipeline.prices import Price, call_cost, load_prices  # noqa: E402

BJ = timezone(timedelta(hours=8))
USAGE_KEYS = ("prompt_tokens", "completion_tokens", "total_tokens", "prompt_cache_hit_tokens", "prompt_cache_miss_tokens")


def now_iso() -> str:
    return datetime.now(BJ).isoformat(timespec="milliseconds")


def slim_usage(usage: dict | None) -> dict | None:
    """把平台返回的 usage 压成账本用的扁平结构。"""
    if not usage:
        return None
    out = {k: int(usage.get(k) or 0) for k in USAGE_KEYS}
    details = usage.get("prompt_tokens_details") or {}
    if not usage.get("prompt_cache_hit_tokens") and details.get("cached_tokens"):
        out["prompt_cache_hit_tokens"] = int(details["cached_tokens"])
        out["prompt_cache_miss_tokens"] = out["prompt_tokens"] - out["prompt_cache_hit_tokens"]
    if "prompt_cache_miss_tokens" not in usage and not out["prompt_cache_miss_tokens"]:
        out["prompt_cache_miss_tokens"] = out["prompt_tokens"] - out["prompt_cache_hit_tokens"]
    out["reasoning_tokens"] = int((usage.get("completion_tokens_details") or {}).get("reasoning_tokens") or 0)
    return out


class Ledger:
    def __init__(self, directory: Path, prices: dict[str, Price], budget: float):
        self.dir = directory
        self.dir.mkdir(parents=True, exist_ok=True)
        self.prices = prices
        self.budget = budget
        self.lock = threading.Lock()
        self.seq: dict[str, int] = {}
        self.spent = 0.0
        # 重启后延续序号和已花金额，预算闸门不会因为重启而清零
        for f in sorted(self.dir.glob("*.jsonl")):
            for line in f.read_text(encoding="utf-8").splitlines():
                if not line.strip():
                    continue
                row = json.loads(line)
                self.seq[row["run"]] = max(self.seq.get(row["run"], 0), int(row.get("seq", 0)))
                self.spent += self._cost(row.get("model"), row.get("usage"))

    def _cost(self, model: str | None, usage: dict | None) -> float:
        price = self.prices.get(model or "")
        return call_cost(usage, price).total if price and usage else 0.0

    def next_seq(self, run: str) -> int:
        with self.lock:
            self.seq[run] = self.seq.get(run, 0) + 1
            return self.seq[run]

    def over_budget(self) -> bool:
        with self.lock:
            return self.spent >= self.budget

    def write(self, row: dict) -> None:
        with self.lock:
            self.spent += self._cost(row.get("model"), row.get("usage"))
            with (self.dir / f"{row['run']}.jsonl").open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(row, ensure_ascii=False) + "\n")


def make_handler(ledger: Ledger, upstream: str, timeout: float):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *_):  # 安静
            pass

        def _reply(self, status: int, body: bytes, content_type: str = "application/json", extra: dict | None = None):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def _route(self):
            parts = self.path.lstrip("/").split("/", 2)
            if len(parts) < 3 or not parts[2].startswith("v1"):
                return None
            return parts[0], parts[1], "/" + parts[2]

        def do_GET(self):
            self._forward(b"")

        def do_POST(self):
            length = int(self.headers.get("Content-Length") or 0)
            self._forward(self.rfile.read(length) if length else b"")

        def _forward(self, body: bytes):
            route = self._route()
            if route is None:
                return self._reply(404, b'{"error":"use /{role}/{run}/v1/..."}')
            role, run, rest = route
            try:
                req_json = json.loads(body) if body else {}
            except json.JSONDecodeError:
                req_json = {}
            is_chat = self.command == "POST" and rest.startswith("/v1/chat/completions")
            if is_chat and ledger.over_budget():
                return self._reply(402, json.dumps({"error": {"message": "ledger budget exceeded", "type": "budget"}}).encode())

            seq = ledger.next_seq(run) if is_chat else 0
            trace_id = f"{run}-{seq:05d}"
            headers = {"Content-Type": self.headers.get("Content-Type") or "application/json"}
            if self.headers.get("Authorization"):
                headers["Authorization"] = self.headers["Authorization"]
            if is_chat:
                headers["X-Trace-Id"] = trace_id

            row = {
                "ts_start": now_iso(),
                "role": role,
                "run": run,
                "seq": seq,
                "model": req_json.get("model"),
                "trace_id": trace_id,
                "n_messages": len(req_json.get("messages") or []),
                "n_tools": len(req_json.get("tools") or []),
            }
            t0 = time.monotonic()
            status, resp_body, resp_ct, echoed, error = 502, b"", "application/json", None, None
            try:
                req = urllib.request.Request(upstream + rest, data=body or None, headers=headers, method=self.command)
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    status, resp_body = resp.status, resp.read()
                    resp_ct = resp.headers.get("Content-Type") or resp_ct
                    echoed = resp.headers.get("x-siliconcloud-trace-id")
            except urllib.error.HTTPError as e:
                status, resp_body = e.code, e.read()
                resp_ct = e.headers.get("Content-Type") or resp_ct
                echoed = e.headers.get("x-siliconcloud-trace-id")
                error = resp_body[:300].decode("utf-8", "replace")
            except Exception as e:  # 超时、连接中断
                status = 504 if "timed out" in str(e).lower() else 502
                error = f"{type(e).__name__}: {e}"[:300]
                resp_body = json.dumps({"error": {"message": error, "type": "gateway"}}).encode()

            if is_chat:
                usage = response_id = None
                if status == 200:
                    try:
                        data = json.loads(resp_body)
                        usage, response_id = slim_usage(data.get("usage")), data.get("id")
                    except json.JSONDecodeError:
                        error = "non-json 200 response"
                row.update(
                    ts_end=now_iso(),
                    latency_ms=round((time.monotonic() - t0) * 1000),
                    http_status=status,
                    response_id=response_id,
                    upstream_trace_id=echoed,
                    usage=usage,
                    error=error,
                )
                ledger.write(row)
            self._reply(status, resp_body, resp_ct, {"x-ledger-trace-id": trace_id} if is_chat else None)

    return Handler


def serve(port: int, ledger_dir: Path, prices_path: Path, budget: float, upstream: str, timeout: float = 600.0):
    ledger = Ledger(ledger_dir, load_prices(prices_path), budget)
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(ledger, upstream.rstrip("/"), timeout))
    server.daemon_threads = True
    server.ledger = ledger  # type: ignore[attr-defined]
    return server


def main():
    root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser(description="记账转发：逐请求落账本")
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--ledger-dir", type=Path, default=root / "data/raw/ledger")
    ap.add_argument("--prices", type=Path, default=root / "data/prices/siliconflow-2026-12-14.json")
    ap.add_argument("--budget", type=float, default=40.0, help="累计实付上限（元），超过后返回 402")
    ap.add_argument("--upstream", default="https://api.siliconflow.cn")
    args = ap.parse_args()
    server = serve(args.port, args.ledger_dir, args.prices, args.budget, args.upstream)
    print(f"ledger proxy on 127.0.0.1:{args.port} -> {args.upstream}  budget ¥{args.budget}  spent ¥{server.ledger.spent:.4f}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
