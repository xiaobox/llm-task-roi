"""把接入记账转发之前的调试调用回填进账本（一次性脚本）。

2026-12-14 最早的几次调用是直连平台的，没有经过记账转发：
- 2 个英文试跑任务（Agent 与用户模拟器都用 deepseek-ai/DeepSeek-V3.2），用量取自评测结果文件里的平台原始返回；
- 5 次直连试调，用量取自当时的接口返回。
回填的每一行都标 "source": "reconstructed"，在对账里归入“调试”。
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from gateway.ledger_proxy import slim_usage  # noqa: E402

results = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
rows, seq = [], 0


def add(role, model, ts, usage, rid=None):
    global seq
    seq += 1
    rows.append({"ts_start": ts, "ts_end": ts, "latency_ms": 0, "role": role, "run": "prelude", "seq": seq, "model": model, "http_status": 200,
                 "response_id": rid, "trace_id": f"prelude-{seq:05d}", "upstream_trace_id": None, "usage": slim_usage(usage), "error": None, "source": "reconstructed"})


def direct(model, prompt, completion, reasoning=0, ts="2026-12-14T19:14:00.000+08:00"):
    add("debug", model, ts, {"prompt_tokens": prompt, "completion_tokens": completion, "total_tokens": prompt + completion,
                             "prompt_cache_hit_tokens": 0, "prompt_cache_miss_tokens": prompt, "completion_tokens_details": {"reasoning_tokens": reasoning}})


direct("Qwen/Qwen3-8B", 180, 24)
direct("deepseek-ai/DeepSeek-V3.2", 326, 118)
for sim in results["simulations"]:
    for m in sim["messages"]:
        rd = m.get("raw_data")
        if isinstance(rd, dict) and rd.get("usage"):
            add("debug", rd.get("model") or "deepseek-ai/DeepSeek-V3.2", (m.get("timestamp") or sim["start_time"])[:23] + "+08:00", rd["usage"], rd.get("id"))
direct("zai-org/GLM-5.3-Flash", 177, 39, 26, ts="2026-12-14T19:27:00.000+08:00")
direct("zai-org/GLM-5.3", 177, 53, 29, ts="2026-12-14T19:27:00.000+08:00")
direct("Pro/deepseek-ai/DeepSeek-V3.2", 326, 62, ts="2026-12-14T19:27:00.000+08:00")

out = ROOT / "data/raw/ledger/prelude.jsonl"
out.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n", encoding="utf-8")
tot = sum(r["usage"]["total_tokens"] for r in rows)
print(f"{len(rows)} 行 → {out.relative_to(ROOT)}，合计 {tot / 1000:.4f} K tokens")
