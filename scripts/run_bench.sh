#!/bin/zsh
# 通过记账转发，在硅基流动上跑 τ-bench 航旅任务（中文）。
# 用法：TAU2_DIR=<tau2-bench 目录> scripts/run_bench.sh <run 标签> <agent 模型> [tau2 的其他参数]
# 前置：另开一个终端启动 `python gateway/ledger_proxy.py`；.env 里有 SILICONFLOW_API_KEY。
set -euo pipefail
RUN=$1; MODEL=$2; shift 2
ROOT=${0:A:h:h}
: ${TAU2_DIR:?需要 TAU2_DIR 指向 sierra-research/tau2-bench 的本地克隆}
SIM_MODEL=${SIM_MODEL:-Pro/deepseek-ai/DeepSeek-V3.2}   # 用户模拟器与裁判：账单里单独一行
BASE=${LEDGER_BASE:-http://127.0.0.1:8787}

set -a; source $ROOT/.env; set +a
export OPENAI_API_KEY=$SILICONFLOW_API_KEY
# 兜底：任何没有显式指定地址的调用都走 debug 路由，在账本里看得见
export OPENAI_API_BASE=$BASE/debug/$RUN/v1 OPENAI_BASE_URL=$BASE/debug/$RUN/v1
export NO_PROXY=127.0.0.1,localhost

cd $TAU2_DIR
uv run tau2 run --benchmark none --domain airline --language zh \
  --agent-llm "openai/$MODEL" \
  --agent-llm-args "{\"temperature\": 0.0, \"api_base\": \"$BASE/agent/$RUN/v1\"}" \
  --user-llm "openai/$SIM_MODEL" \
  --user-llm-args "{\"temperature\": 0.0, \"api_base\": \"$BASE/user/$RUN/v1\"}" \
  --communicate-judge "{\"model\": \"openai/$SIM_MODEL\", \"model_args\": {\"temperature\": 0.0, \"api_base\": \"$BASE/judge/$RUN/v1\"}}" \
  --num-trials 1 --max-concurrency ${CONCURRENCY:-5} --save-to "$RUN" "$@"
