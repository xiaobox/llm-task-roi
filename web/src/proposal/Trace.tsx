import type { ReactNode } from "react";
import { useJson } from "../lib/data";
import { cny, int } from "../lib/format";
import type { Reconcile, Summary, TaskDetail } from "../lib/types";
import { CASE_ID, CASE_RUN } from "./caseScript";
import { useDrawer } from "./Drawer";
import { taskDrawer } from "./drawers";
import { paramsOf } from "./Method";
import { Scope, SecHead, Tag } from "./ui";

interface LedgerSample {
  file: string;
  record: Record<string, unknown> & { trace_id: string; model: string; ts_start: string; usage: Record<string, number> };
}

const CATEGORY: Record<string, [string, string]> = {
  agent: ["业务 Agent", "计入每成功完成一单的成本"],
  user: ["扮演客户的模型", "实验开销，真实业务里没有"],
  judge: ["裁判模型", "实验开销，上线后对应人工抽检"],
  debug: ["调试与连通性测试", "正式采集之前的试跑"],
};

/** 记账记录原样排版，标出算钱和查证要用的字段 */
const HL: Record<string, string> = {
  trace_id: "转发时生成，写进请求头",
  upstream_trace_id: "平台在响应头里原样带回",
  response_id: "响应编号",
  prompt_cache_miss_tokens: "按输入价",
  prompt_cache_hit_tokens: "按缓存价",
  completion_tokens: "按输出价",
};

function JsonRecord({ rec }: { rec: Record<string, unknown> }) {
  // 一行一个块：放不下时，注释折到下一行（悬挂缩进），而不是被右边截掉
  const lines: ReactNode[] = [];
  const walk = (k: string | null, v: unknown, ind: number, last: boolean) => {
    const pad = " ".repeat(ind);
    const key = k === null ? null : (
      <>
        <span className="jr-k">"{k}"</span>:{" "}
      </>
    );
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const es = Object.entries(v as Record<string, unknown>);
      lines.push(
        <span className="jr-ln" key={lines.length}>
          <span className="jr-c">
            {pad}
            {key}
            {"{"}
          </span>
        </span>,
      );
      es.forEach(([kk, vv], i) => walk(kk, vv, ind + 2, i === es.length - 1));
      lines.push(
        <span className="jr-ln" key={lines.length}>
          <span className="jr-c">
            {pad}
            {"}"}
            {last ? "" : ","}
          </span>
        </span>,
      );
      return;
    }
    const hl = k ? HL[k] : undefined;
    lines.push(
      <span className={`jr-ln${hl ? " jr-hl" : ""}`} key={lines.length}>
        <span className="jr-c">
          {pad}
          {key}
          <span className="jr-v">{JSON.stringify(v)}</span>
          {last ? "" : ","}
        </span>
        {hl && (
          <>
            {" "}
            <span className="jr-note">← {hl}</span>
          </>
        )}
      </span>,
    );
  };
  walk(null, rec, 0, true);
  return (
    <pre className="jr" tabIndex={0} aria-label="原始记账记录">
      {lines}
    </pre>
  );
}

/** 第 08 节：一路点下去——每成功完成一单 → 这一单 → 这一次调用 → 账本一行 → 平台账单一行；再给对账表和一条原始记录 */
export function Trace({ summary }: { summary: Summary }) {
  const open = useDrawer();
  const recon = useJson<Reconcile>("reconcile.json");
  const sample = useJson<LedgerSample>("ledger-sample.json");
  const task = useJson<TaskDetail>(`task/${CASE_RUN}/${CASE_ID}.json`);
  const p = paramsOf(summary);
  const m = summary.models.find((x) => x.run === CASE_RUN)!;
  const b = m.breakdown;

  if (recon.status !== "ready" || sample.status !== "ready" || task.status !== "ready")
    return (
      <section className="sec sec-trace" id="trace" aria-labelledby="trace-t">
        <SecHead id="trace" />
        <p className="mo-wait">读取账本和账单…</p>
      </section>
    );

  const r = recon.data;
  const rec = sample.data.record;
  const t = task.data;
  const idx = t.calls_detail.findIndex((c) => c.trace_id === rec.trace_id);
  const call = t.calls_detail[idx];
  const day = rec.ts_start.slice(0, 10);
  const row = r.rows.find((x) => x.day === day && x.model === rec.model)!;
  const billed = r.rows.reduce((a, x) => a + x.ledger_calls, 0);
  const diff = r.totals.ledger_cny - r.totals.bill_cny;
  const agentCny = r.by_category.agent?.cny ?? 0;
  const taskPaid = summary.models.reduce((a, x) => a + x.model_cost.paid, 0);
  const per = (x: number) => `¥${x}/百万`;
  const pr = m.price;

  const steps: { lvl: string; what: string; value: string; how: ReactNode; src: ReactNode; act?: () => void }[] = [
    { lvl: "整批", what: `${m.name} · 每成功完成一单`, value: cny(b.per_done, { digits: 2 }), how: <>全部花费 {cny(b.total, { digits: 2 })} ÷ 最终办成 {b.n} 单</>, src: "实测 50 单的汇总" },
    {
      lvl: "一单",
      what: `第 ${CASE_ID} 单 · 办错`,
      value: cny(t.cost + p.rework_cost + p.compensation, { digits: 2 }),
      how: (
        <>
          {t.calls_detail.length} 次调用 {cny(t.cost, { digits: 3 })} + 返工 {cny(p.rework_cost, { digits: 0 })} + 赔偿 {cny(p.compensation, { digits: 0 })}
        </>
      ),
      src: "这一单的对话和全部调用记录",
      act: () => open(taskDrawer(CASE_RUN, m.name, CASE_ID, call?.seq)),
    },
    {
      lvl: "一次调用",
      what: `第 ${idx + 1} 次 · 执行取消`,
      value: cny(call?.cost, { digits: 4 }),
      how: (
        <>
          {int(rec.usage.prompt_cache_miss_tokens)} × {per(pr.input)} + {int(rec.usage.prompt_cache_hit_tokens)} × {per(pr.cached ?? pr.input)} + {int(rec.usage.completion_tokens)} × {per(pr.output)}
        </>
      ),
      src: (
        <>
          追踪号 <code>{rec.trace_id}</code>
        </>
      ),
    },
    {
      lvl: "账本一行",
      what: `${day} · ${rec.model}`,
      value: cny(row.ledger_cny, { digits: 4 }),
      how: <>这一天这个模型的 {int(row.ledger_calls)} 次计费调用逐条相加，其中 {int(m.calls)} 次是这批 50 单的 Agent</>,
      src: "账本按“天 × 模型”汇总",
    },
    {
      lvl: "平台账单",
      what: "控制台费用明细的同一行",
      value: cny(row.bill_cny, { digits: 4 }),
      how: <>差额 {cny(Math.abs(row.diff_cny), { digits: 4 })}</>,
      src: r.bill.granularity ? `账单粒度：${r.bill.granularity}` : "平台账单",
    },
  ];

  return (
    <section className="sec sec-trace" id="trace" aria-labelledby="trace-t">
      <SecHead id="trace" tags={<Tag kind="real">账本、账单为实测</Tag>} />

      <div className="tr">
        <ol className="tr-chain">
          {steps.map((s, i) => (
            <li key={s.lvl} className={i === steps.length - 1 ? "tr-last" : undefined}>
              <p className="tr-lvl">
                <span className="num">{i + 1}</span>
                {s.lvl}
              </p>
              <div className="tr-body">
                <p className="tr-what">{s.what}</p>
                <p className="tr-val num">{s.value}</p>
                <p className="tr-how">{s.how}</p>
                <p className="tr-src">
                  {s.src}
                  {s.act && (
                    <button className="tr-open" onClick={s.act}>
                      看对话和 {t.calls_detail.length} 次调用 ↗
                    </button>
                  )}
                </p>
              </div>
            </li>
          ))}
        </ol>
        <div className="tr-rec">
          <p className="tr-rec-h">
            第 3 步那一次调用，账本里的原始记录 <Tag kind="real" />
          </p>
          <JsonRecord rec={rec} />
          <p className="tr-rec-n">
            账本里不存金额，只存用量：金额按调用当时的价目表版本算，价目表换了也能重算。上线时，记录里再加三个字段：业务系统传来的工单号、价目表版本、模型和提示词版本。这次实测靠响应编号把调用和对话对上。
          </p>
        </div>
      </div>

      <div className="rc">
        <div className="rc-main">
          <h3>
            {int(billed)} 次计费调用，账本与平台账单逐行相减
          </h3>
          {r.rows.every((x) => Math.abs(x.diff_cny) < 5e-5) && (
            <p className="rc-ok">
              <span className="rc-ok-i" aria-hidden="true">✓</span>
              {r.rows.length} 行全部一致，差额 ¥{Math.abs(diff).toFixed(4)}
            </p>
          )}
          <div className="dw-table-wrap">
            <table className="rc-t">
              <thead>
                <tr>
                  <th>模型（{day}）</th>
                  <th className="r rc-calls">计费调用</th>
                  <th className="r">账本金额</th>
                  <th className="r">账单金额</th>
                  <th className="r">差额</th>
                </tr>
              </thead>
              <tbody>
                {r.rows.map((x) => (
                  <tr key={x.model} className={x.model === rec.model ? "on" : undefined}>
                    <td className="mono">{x.model}</td>
                    <td className="r num rc-calls">{int(x.ledger_calls)}</td>
                    <td className="r num">{x.ledger_cny.toFixed(4)}</td>
                    <td className="r num">{x.bill_cny === null ? "—" : x.bill_cny.toFixed(4)}</td>
                    <td className={`r num${Math.abs(x.diff_cny) < 5e-5 ? " rc-zero" : ""}`}>{Math.abs(x.diff_cny).toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>合计</td>
                  <td className="r num rc-calls">{int(billed)}</td>
                  <td className="r num">{r.totals.ledger_cny.toFixed(4)}</td>
                  <td className="r num">{r.totals.bill_cny.toFixed(4)}</td>
                  <td className={`r num${Math.abs(diff) < 5e-5 ? " rc-zero" : ""}`}>{Math.abs(diff).toFixed(4)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="rc-n">
            平台账单最细到“{r.bill.granularity ?? "天 × 模型"}”，再往下的归因靠自己的账本；单次调用凭追踪号去平台查。另有 {r.failed_calls} 次报错的调用，平台没有计费。Pro/ 开头的那一行是扮演客户和做判定的模型，属于实验开销。
          </p>
        </div>
        <div className="rc-side">
          <h3>账单上的钱去了哪</h3>
          <table className="rc-t">
            <tbody>
              {Object.entries(r.by_category)
                .sort((a, z) => z[1].cny - a[1].cny)
                .map(([k, v]) => (
                  <tr key={k} className={k === "agent" ? "on" : undefined}>
                    <th>
                      <b>{CATEGORY[k]?.[0] ?? k}</b>
                      <span>{CATEGORY[k]?.[1]}</span>
                      <i className="rc-bar" style={{ width: `${(v.cny / r.totals.ledger_cny) * 100}%` }} aria-hidden="true" />
                    </th>
                    <td className="r num">{int(v.calls - v.failed_calls)} 次</td>
                    <td className="r num">{cny(v.cny, { digits: 2 })}</td>
                  </tr>
                ))}
            </tbody>
            <tfoot>
              <tr>
                <th>
                  <b>合计</b>
                </th>
                <td className="r num">{int(billed)} 次</td>
                <td className="r num">{cny(r.totals.ledger_cny, { digits: 2 })}</td>
              </tr>
            </tfoot>
          </table>
          <p className="rc-n">
            业务 Agent 的 {cny(agentCny, { digits: 4 })}，等于三个模型 150 单的模型费之和 {cny(taskPaid, { digits: 4 })}：每成功完成一单的分子，和平台账单是同一笔钱。
          </p>
        </div>
      </div>
      <Scope id="trace" />
    </section>
  );
}
