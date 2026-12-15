# 办成一单，到底花了多少钱

企业每个月都能拿到模型账单，账单却回答不了一个问题：平均每成功完成一项业务任务，花了多少钱。

这个仓库给出一套算法，并用航空客服 Agent 在硅基流动上真实跑的 150 个任务来验证：逐次记账、按任务归集、按结果判定、和平台账单对账，最后算出“每成功完成一单的综合成本”和相对纯人工的投入产出比。

在线页面：<https://xiaobox.github.io/llm-task-roi/>

## 口径

```
每成功完成一单的综合成本 = ( 全部任务的模型费 × 折扣 + 人工接手 + 返工 + 赔偿 ) ÷ 最终办成的任务数
```

分子分母要配对。分子只有模型费时，分母是 Agent 自己办成的单数；分子加上了人工接手、返工、赔偿，分母就得是最终办成的单数，不管最后是谁办成的。完整的推导、结果分类和上线后的结算方法见 [docs/methodology.md](docs/methodology.md)。

## 仓库里有什么

| 目录 | 内容 |
|---|---|
| `gateway/ledger_proxy.py` | 记账转发。所有请求经它转给平台，逐次写下用量、缓存命中、耗时、状态码，带预算上限。只用标准库。 |
| `pipeline/` | 计价、事件归集、结果判定、指标、对账、改单前规则校验的重放（`guard.py`）、月度模拟，以及一键重算 `build.py`。 |
| `data/raw/ledger/` | 原始账本，每次模型调用一行（JSONL）。 |
| `data/raw/runs/` | 评测框架输出的任务记录（对话、工具调用、判分），gzip 压缩。 |
| `data/prices/` | 带日期的价目表快照。 |
| `data/bill/` | 从平台费用明细页抄录的账单行，用来对账。 |
| `data/experiment.json` | 实验配置、五个假设参数及其依据。 |
| `data/env/flight-status.json` | 规则校验用到的 43 个航班日的状态，取自评测集的航班数据库，注明了来源和哈希。 |
| `web/` | 静态页面（Vite + React + TypeScript，图表为手写 SVG，没有外部请求）。 |
| `tests/` | 测试。`tests/vectors/metrics.json` 是 Python 与前端共用的口径测试向量。 |

## 自己重算一遍

不需要密钥，不产生任何调用。

```bash
uv run python -m pipeline.build   # 从原始账本和任务记录重算页面用到的全部数字
uv run pytest                     # 口径、记账、对账的测试
cd web && npm ci && npm run dev   # 本地看页面
```

`make check` 会跑完测试、重算、构建，并确认页面脚本里没有外部地址。

## 自己重跑一遍

需要一个硅基流动的密钥，三个模型各 50 个任务，这次实测花了 31.7 元（含扮演客户的模型和调试）。

```bash
# 1. 任务集
git clone https://github.com/sierra-research/tau2-bench && cd tau2-bench && git checkout d922290 && uv sync && cd ..
export TAU2_DIR=$PWD/tau2-bench

# 2. 密钥放进 .env（已在 .gitignore 里）
echo "SILICONFLOW_API_KEY=你的密钥" > .env && chmod 600 .env

# 3. 起记账转发，带预算上限（元）
python gateway/ledger_proxy.py --budget 40 &

# 4. 跑三个模型
scripts/run_bench.sh air-zh-flash zai-org/GLM-5.3-Flash
scripts/run_bench.sh air-zh-v32   deepseek-ai/DeepSeek-V3.2
scripts/run_bench.sh air-zh-glm53 zai-org/GLM-5.3

# 5. 把任务记录拷进仓库后重算
for r in flash v32 glm53; do gzip -c $TAU2_DIR/data/simulations/air-zh-$r/results.json > data/raw/runs/air-zh-$r.json.gz; done
uv run python -m pipeline.build
```

换场景时要改的只有两处：`pipeline/outcomes.py` 里“怎样算办成”的判定，和 `data/experiment.json` 里的人工成本参数。计价、归集、对账、指标都不用动。

## 数据说明

- 模型调用的用量和费用是实测，来自记账转发写下的账本，并与平台费用明细对过账。
- 人工接手、返工、赔偿、纯人工基线、折扣这五个数是假设，依据写在 `data/experiment.json` 里。页面第 05 节可以换成您自己的人工单价、办错代价和月单量。
- 第 05 节“改单前加规则校验”和“只查不改”是推演：把政策规则放在实测的每次写操作前重放，看能拦下哪些办错的单；或者把要改单的单都在改之前转人工。不含校验服务本身的成本。方法见 [docs/methodology.md](docs/methodology.md) 2.6、2.7。
- 第 06 节“技术方案”画出要新增和要改的部件、接口约定和三张表。其中记账网关在本次实测中真实运行（正式采集的调用全部经过它），改单前校验在实测记录上重放，结果回写在实测中由评测程序的判定代替。
- 第 07 节“看板”是模拟数据：用实测任务作样本池有放回抽样，随机种子固定，可重跑。看板上的报警由规则套在模拟数据上算出。
- `data/raw/ledger/prelude.jsonl` 是正式采集前的连通性测试，当时还没有起记账转发，这 40 行是事后按响应记录补记的，每行标了 `"source": "reconstructed"`。

## 说明

这是个人整理的方案，不代表任何平台的官方观点。模型价格取自硅基流动公开价目表，实际计费以平台账单为准。任务来自开源评测集 [τ-bench](https://github.com/sierra-research/tau2-bench)（MIT）。本仓库的代码以 MIT 许可发布。
