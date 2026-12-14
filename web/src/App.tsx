import { useEffect, useMemo, useState } from "react";
import { cpst } from "./lib/calc";
import { useJson } from "./lib/data";
import { int } from "./lib/format";
import type { Month, Params, Reconcile, Summary } from "./lib/types";
import { Answer } from "./sections/Answer";
import { Calculator } from "./sections/Calculator";
import { Limits } from "./sections/Limits";
import { Live } from "./sections/Live";
import { Measured } from "./sections/Measured";
import { Method } from "./sections/Method";
import { ReconcileSection } from "./sections/Reconcile";
import { Rollout } from "./sections/Rollout";
import { Trace } from "./sections/Trace";

export const REPO_URL = "https://github.com/xiaobox/llm-task-roi";

const CHAPTERS = [
  ["answer", "结论"],
  ["method", "口径"],
  ["measured", "实测"],
  ["calculator", "换成你的数"],
  ["trace", "逐条追溯"],
  ["reconcile", "对账"],
  ["live", "上线以后"],
  ["rollout", "落地分工"],
  ["limits", "假设与局限"],
] as const;

function useActiveChapter(ready: boolean) {
  const [active, setActive] = useState<string>(CHAPTERS[0][0]);
  useEffect(() => {
    if (!ready) return;
    const els = CHAPTERS.map(([id]) => document.getElementById(id)).filter((e): e is HTMLElement => !!e);
    const onScroll = () => {
      const line = window.innerHeight * 0.3;
      let current = els[0]?.id ?? "";
      for (const el of els) if (el.getBoundingClientRect().top <= line) current = el.id;
      setActive(current);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [ready]);
  return active;
}

export function App() {
  const summary = useJson<Summary>("summary.json");
  const recon = useJson<Reconcile>("reconcile.json");
  const month = useJson<Month>("month.json");
  const ready = summary.status === "ready";
  const active = useActiveChapter(ready);

  const defaults = useMemo<Params | null>(() => {
    if (summary.status !== "ready") return null;
    const p = summary.data.params;
    return { handoff_cost: p.handoff_cost.value, rework_cost: p.rework_cost.value, compensation: p.compensation.value, discount: p.discount.value, human_baseline: p.human_baseline.value };
  }, [summary]);
  const [params, setParams] = useState<Params | null>(null);
  const current = params ?? defaults;

  if (summary.status === "loading") {
    return (
      <div className="shell">
        <main className="main">
          <div className="state" style={{ paddingTop: 96 }}>
            正在读取实测数据。
            <div className="skeleton" style={{ width: "60%" }} />
            <div className="skeleton" style={{ width: "40%" }} />
          </div>
        </main>
      </div>
    );
  }
  if (summary.status === "error" || !current || !defaults) {
    return (
      <div className="shell">
        <main className="main">
          <div className="state" style={{ paddingTop: 96 }}>
            数据没有读出来：{summary.status === "error" ? summary.message : "参数缺失"}。
            {summary.status === "error" && (
              <button className="btn" onClick={summary.retry}>
                重新读取
              </button>
            )}
          </div>
        </main>
      </div>
    );
  }

  const s = summary.data;
  const totalTasks = s.models.reduce((a, m) => a + m.n, 0);
  const totalCalls = recon.status === "ready" ? recon.data.total_calls : s.models.reduce((a, m) => a + m.calls, 0);
  const live = s.models.map((model) => ({ model, b: cpst(model.rows, current) }));
  const base = s.models.map((model) => ({ model, b: cpst(model.rows, defaults) }));

  return (
    <div className="shell">
      <nav className="toc" aria-label="目录">
        <div className="toc-title">目录</div>
        {CHAPTERS.map(([id, label]) => (
          <a key={id} href={`#${id}`} aria-current={active === id}>
            {label}
          </a>
        ))}
      </nav>
      <main className="main">
        <header className="masthead">
          <h1>办成一单，到底花了多少钱</h1>
          <p className="lede">
            企业每个月都能拿到模型账单，账单却回答不了一个问题：平均每成功完成一项业务任务，花了多少钱。这里给出一套算法，用航空客服 Agent 在硅基流动上真实跑了 {totalTasks} 个任务来验证，再说明上线以后怎么持续观测、怎么逐笔追溯。
          </p>
          <div className="byline">
            <span>
              <b>个人方案 · 非官方文件</b>
            </span>
            <span className="num">实测日期 {s.experiment.run_date}</span>
            <span className="num">
              {totalTasks} 个任务，{int(totalCalls)} 次模型调用
            </span>
            <span>
              <a href={REPO_URL}>代码与原始数据</a>
            </span>
          </div>
        </header>

        <Answer summary={s} base={base} params={defaults} />
        <Method summary={s} params={defaults} />
        <Measured summary={s} recon={recon.status === "ready" ? recon.data : null} />
        <Calculator summary={s} live={live} params={current} defaults={defaults} onChange={setParams} />
        <Trace summary={s} />
        <ReconcileSection recon={recon} summary={s} />
        <Live month={month} summary={s} />
        <Rollout />
        <Limits summary={s} />

        <footer className="colophon">
          <div className="cols">
            <div>
              <h4>怎么自己重算一遍</h4>
              <p>仓库里有原始账本、任务记录和价目表快照。下面一条命令重算本页的全部数字，不需要密钥，也不产生任何调用。</p>
              <pre className="cmd">{`git clone ${REPO_URL}.git && cd llm-task-roi\nuv run python -m pipeline.build   # 重算全部数字\nuv run pytest                     # 口径与对账的测试`}</pre>
            </div>
            <div>
              <h4>说明</h4>
              <p>
                这是个人整理的方案，不代表任何平台的官方观点。模型价格取自硅基流动公开价目表（{s.prices.captured_at} 抄录），实际计费以平台账单为准。任务来自开源评测集{" "}
                <a href={s.experiment.benchmark.repo}>{s.experiment.benchmark.name}</a>（{s.experiment.benchmark.license}，提交 <span className="mono">{s.experiment.benchmark.commit}</span>）。页面数据生成于 {s.generated_at.slice(0, 16).replace("T", " ")}。
              </p>
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
}
