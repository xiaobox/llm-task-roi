import { useState, type ReactNode } from "react";
import { cpst, perFinal, rates } from "../lib/calc";
import { cny, pct } from "../lib/format";
import type { ModelSummary, Outcome, Params, Row, Summary } from "../lib/types";
import { More, useDrawer, type DrawerContent } from "./Drawer";
import { OUTCOME } from "./drawers";
import { Num, Scope, SecHead, Tag } from "./ui";

export const paramsOf = (s: Summary): Params => ({
  handoff_cost: s.params.handoff_cost.value,
  rework_cost: s.params.rework_cost.value,
  compensation: s.params.compensation.value,
  discount: s.params.discount.value,
  human_baseline: s.params.human_baseline.value,
});

type TermId = "fee" | "handoff" | "rework" | "comp" | "den";

interface Term {
  id: TermId;
  name: string;
  value: string;
  sub?: string[];
  basis: ReactNode;
  what: ReactNode;
  measured: ReactNode;
  source: ReactNode;
  pitfall: ReactNode;
}

/** “为什么分母不用 Agent 的成功数”：两个方案各 10 单，数字由同一套计算函数算出 */
function mismatch(p: Params) {
  const a: Row[] = [...Array(5).fill(["resolved", 0]), ...Array(5).fill(["unneeded_handoff", 0])];
  const b: Row[] = [...Array(9).fill(["resolved", 4.5]), ...Array(1).fill(["unneeded_handoff", 4.5])];
  const ca = cpst(a, p);
  const cb = cpst(b, p);
  return { ca, cb, wrongA: ca.total / ca.n_success, wrongB: cb.total / cb.n_success };
}

function terms(m: ModelSummary, p: Params): Term[] {
  const b = m.breakdown;
  const mc = m.model_cost;
  const fee = b.model_on_success + b.model_on_failure;
  const o = m.outcomes;
  const failHandoff = o.unneeded_handoff + o.info_gap + o.not_done + o.aborted;
  const ex = mismatch(p);
  return [
    {
      id: "fee",
      name: "模型费",
      value: cny(fee, { digits: 2 }),
      sub: [`按公开价 × 折扣 ${p.discount}`, `含没办成的单 ${cny(mc.on_failure, { digits: 2 })}`, mc.retry ? `含重试 ${cny(mc.retry, { digits: 3 })}` : "没有重试"],
      basis: <Tag kind="real" />,
      what: <>每一次调用 = 未命中缓存的输入 × 输入价 + 命中缓存的输入 × 缓存价 + 输出 × 输出价，再乘企业折扣系数。全部任务的调用都算，包括没办成的单、报错之后的重试。</>,
      measured: (
        <>
          {m.calls} 次调用。全部按输入价算是 {cny(mc.list, { digits: 2 })}；缓存命中 {pct(m.cache_hit_rate)} 之后实付 {cny(mc.paid, { digits: 2 })}；折扣系数 {p.discount}（按公开价目表）。其中没办成的单花了 {cny(mc.on_failure, { digits: 2 })}，{mc.retry ? <>报错后的重试花了 {cny(mc.retry, { digits: 3 })}。</> : "没有报错后的重试。"}
        </>
      ),
      source: <>记账网关逐次记下 token 用量、单价和追踪号；每天按“天 × 密钥 × 模型”与平台账单逐行核对（见 08）。</>,
      pitfall: <>按标价估算，不算缓存命中。本次会把模型费高估成实付的 {(mc.list / mc.paid).toFixed(1)} 倍。</>,
    },
    {
      id: "handoff",
      name: "人工接手",
      value: cny(b.handoff_planned + b.handoff_failure, { digits: 0 }),
      sub: [`规则内转人工 ${o.correct_handoff} 单`, `没办成后接手 ${failHandoff} 单`],
      basis: (
        <>
          <Tag kind="real">单数实测</Tag>
          <Tag kind="assume">单价假设</Tag>
        </>
      ),
      what: <>两种单各算一次人工：Agent 按规则转给人工的单；Agent 没办成、客户回头再来由人工接手的单（包括不必转却转了、办对但告知有误、没办成）。</>,
      measured: (
        <>
          规则内转人工 {o.correct_handoff} 单 × {cny(p.handoff_cost, { digits: 0 })} = {cny(b.handoff_planned, { digits: 0 })}；没办成后接手 {failHandoff} 单 × {cny(p.handoff_cost, { digits: 0 })} = {cny(b.handoff_failure, { digits: 0 })}。
        </>
      ),
      source: <>单数来自每单的办理结果；单价 {cny(p.handoff_cost, { digits: 0 })} 是假设，上线后换成工单系统里的坐席工时 × 人力成本。</>,
      pitfall: <>只算转了人工的单。“Agent 说办好了、客户回头再来”的单也要人工接手，但会话结束时看不出来；本次会漏掉 {o.info_gap + o.not_done} 单、{cny((o.info_gap + o.not_done) * p.handoff_cost, { digits: 0 })}。</>,
    },
    {
      id: "rework",
      name: "返工",
      value: cny(b.rework, { digits: 0 }),
      sub: [`办错 ${o.wrong_action} 单 × ${cny(p.rework_cost, { digits: 0 })}`],
      basis: (
        <>
          <Tag kind="real">单数实测</Tag>
          <Tag kind="assume">单价假设</Tag>
        </>
      ),
      what: <>Agent 改了订单、改错了，由人工把订单改回来。</>,
      measured: (
        <>
          办错 {o.wrong_action} 单 × {cny(p.rework_cost, { digits: 0 })} = {cny(b.rework, { digits: 0 })}。
        </>
      ),
      source: <>“办错”由评测集的标准答案判定：订单最终状态与标准答案不一致，且 Agent 做过写操作。上线后对应质检抽查和客诉回流。</>,
      pitfall: <>只看会话有没有正常结束。办错的单在系统里是“已办结”，要靠质检和客诉才发现；本次有 {o.wrong_action} 单会被当成办成。</>,
    },
    {
      id: "comp",
      name: "赔偿",
      value: cny(b.compensation, { digits: 0 }),
      sub: [`办错 ${o.wrong_action} 单 × ${cny(p.compensation, { digits: 0 })}`],
      basis: (
        <>
          <Tag kind="real">单数实测</Tag>
          <Tag kind="assume">单价假设</Tag>
        </>
      ),
      what: <>办错的单给客户的补偿。</>,
      measured: (
        <>
          办错 {o.wrong_action} 单 × {cny(p.compensation, { digits: 0 })} = {cny(b.compensation, { digits: 0 })}。
        </>
      ),
      source: <>单价 {cny(p.compensation, { digits: 0 })} 是假设，上线后取客诉赔付记录。这里只计一笔固定赔偿，没算客户多退走的钱（02 的第 48 单退走了 ¥1,960），真实损失可能更大。</>,
      pitfall: <>赔偿记在客诉或财务的账上，没挂回 Agent 办的那一单，Agent 的成本就被算低了。要按订单号挂回工单。</>,
    },
    {
      id: "den",
      name: "最终办成的单数",
      value: `${b.n} 单`,
      sub: [`Agent 按规则办成 ${m.n_success} 单`, `人工兜底办成 ${b.n - m.n_success} 单`],
      basis: (
        <>
          <Tag kind="real">Agent 部分实测</Tag>
          <Tag kind="assume">兜底办成为假设</Tag>
        </>
      ),
      what: <>同一项业务只算一次，不管最后是 Agent 办成的还是人工兜底办成的。分子里有谁的钱，分母里就有谁办成的单。</>,
      measured: (
        <>
          Agent 按规则办成 {m.n_success} 单（自动办结 {o.resolved}、规则内转人工 {o.correct_handoff}）；其余 {b.n - m.n_success} 单假设由人工兜底办成，共 {b.n} 单。
        </>
      ),
      source: <>上线后由业务结果判定：工单关闭、7 天内没有再来、没有退款投诉；仍没办成的单不进分母（下方算例）。</>,
      pitfall: (
        <>
          拿 Agent 自己办成的单数当分母。人工兜底的钱算进了分子，人工办成的单却没算进分母：本次会从 {cny(b.per_done, { digits: 2 })} 变成 {cny(m.ladder.full_per_success, { digits: 2 })}，还可能把方案排错。
          <table className="dw-mini">
            <thead>
              <tr>
                <th>每 10 单</th>
                <th className="r">共花</th>
                <th className="r">按 10 单分摊</th>
                <th className="r">只按 Agent 办成的</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>甲：模型免费，一半转人工</td>
                <td className="r num">{cny(ex.ca.total, { digits: 0 })}</td>
                <td className="r num">{cny(ex.ca.per_done ?? null, { digits: 2 })}</td>
                <td className="r num">{cny(ex.wrongA, { digits: 2 })}</td>
              </tr>
              <tr>
                <td>乙：每单模型费 ¥4.5，九成办成</td>
                <td className="r num">{cny(ex.cb.total, { digits: 0 })}</td>
                <td className="r num">{cny(ex.cb.per_done ?? null, { digits: 2 })}</td>
                <td className="r num">{cny(ex.wrongB, { digits: 2 })}</td>
              </tr>
            </tbody>
          </table>
          甲其实更省，第二种算法却说乙更省。
        </>
      ),
    },
  ];
}

const RULES: { outcome: Outcome; how: string; pay: string }[] = [
  { outcome: "resolved", how: "订单最终状态和标准答案一致，该告知的都告知了，没有转人工", pay: "无" },
  { outcome: "correct_handoff", how: "按规则转给人工，订单最终状态和标准答案一致", pay: "人工办理一单" },
  { outcome: "info_gap", how: "订单改对了，但该告诉客户的信息没说或说错了", pay: "客户回头再问，人工接手一单" },
  { outcome: "unneeded_handoff", how: "本来能办，却转给了人工", pay: "人工接手一单" },
  { outcome: "not_done", how: "会话正常结束，订单没改，也没转人工", pay: "客户回头再来，人工接手一单" },
  { outcome: "wrong_action", how: "会话正常结束，订单被改成了错误的状态", pay: "返工，加赔偿" },
  { outcome: "aborted", how: "超出步数上限、连续报错等异常结束", pay: "人工接手一单" },
];

function rulesDrawer(s: Summary): DrawerContent {
  const silent = new Set(s.silent_failures);
  const ok = new Set(s.success_outcomes);
  return {
    kicker: "口径 · 办理结果",
    title: "七种结果：算不算 Agent 办成、之后还要付什么",
    wide: true,
    body: (
      <div className="dw">
        <p className="dw-p">右边三列是这次实测里各模型落在每一类的单数。标“隐性失败”的三类，会话结束时系统记的是“已办结”，账单上看不出来。</p>
        <div className="dw-table-wrap">
          <table className="dw-table">
            <thead>
              <tr>
                <th>结果</th>
                <th>怎么判定</th>
                <th>Agent 办成</th>
                <th>之后还要付</th>
                {s.models.map((m) => (
                  <th key={m.run} className="r">
                    {m.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {RULES.map((r) => (
                <tr key={r.outcome}>
                  <td>
                    <b>{OUTCOME[r.outcome]}</b>
                    {silent.has(r.outcome) && <small className="dw-flag">隐性失败</small>}
                  </td>
                  <td>{r.how}</td>
                  <td>{ok.has(r.outcome) ? "是" : "否"}</td>
                  <td>{r.pay}</td>
                  {s.models.map((m) => (
                    <td key={m.run} className="r num">
                      {m.outcomes[r.outcome]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    ),
  };
}

/** 第 04 节：一个公式，填上实测的数；每一项点开看含义、数据来源和常见误区。下面是分母的三个成功率和两个口径 */
export function Method({ summary }: { summary: Summary }) {
  const open = useDrawer();
  const p = paramsOf(summary);
  const [run, setRun] = useState("air-zh-v32");
  const [sel, setSel] = useState<TermId>("fee");
  const m = summary.models.find((x) => x.run === run)!;
  const ts = terms(m, p);
  const t = ts.find((x) => x.id === sel)!;
  const b = m.breakdown;
  const maxOpen = b.n - m.n_success;
  const [left, setLeft] = useState(0);
  const k = Math.min(left, maxOpen);
  const r = rates(m.rows, k);
  const per = perFinal(b, k);
  const fee = b.model_on_success + b.model_on_failure;
  const num = (id: TermId) => (
    <button key={id} className={`fx-term fx-${id}${sel === id ? " on" : ""}`} onClick={() => setSel(id)} aria-pressed={sel === id}>
      <span className="fx-name">{ts.find((x) => x.id === id)!.name}</span>
      <span className="fx-val num">{ts.find((x) => x.id === id)!.value}</span>
      {ts.find((x) => x.id === id)!.sub?.map((x) => (
        <span key={x} className="fx-sub">
          {x}
        </span>
      ))}
    </button>
  );

  return (
    <section className="sec sec-method" id="method" aria-labelledby="method-t">
      <SecHead id="method" tags={<><Tag kind="real">调用、单数为实测</Tag><Tag kind="assume">单价为假设</Tag></>} />

      <div className="fx-bar">
        <div className="tabs" role="tablist" aria-label="切换模型">
          {summary.models.map((mm) => (
            <button key={mm.run} role="tab" aria-selected={mm.run === run} className={mm.run === run ? "on" : ""} onClick={() => setRun(mm.run)}>
              {mm.name}
            </button>
          ))}
        </div>
        <span className="fx-hint">点公式里任一项，看它怎么算</span>
      </div>

      <div className="fx" role="group" aria-label={`${m.name}：每成功完成一单 = (模型费 + 人工接手 + 返工 + 赔偿) ÷ 最终办成的单数`}>
        <div className="fx-lhs">
          <span className="fx-name">每成功完成一单</span>
          <span className="fx-val num">{cny(b.per_done, { digits: 2 })}</span>
        </div>
        <span className="fx-op">=</span>
        <div className="fx-frac">
          <div className="fx-top">
            <span className="fx-paren">(</span>
            {num("fee")}
            <span className="fx-op">+</span>
            {num("handoff")}
            <span className="fx-op">+</span>
            {num("rework")}
            <span className="fx-op">+</span>
            {num("comp")}
            <span className="fx-paren">)</span>
          </div>
          <div className="fx-bot">{num("den")}</div>
        </div>
      </div>

      <div className="fx-card" aria-live="polite">
        <p className="fx-card-h">
          <b>{t.name}</b>
          {t.basis}
        </p>
        <dl>
          <dt>是什么</dt>
          <dd>{t.what}</dd>
          <dt>本次实测</dt>
          <dd>{t.measured}</dd>
          <dt>数据从哪来</dt>
          <dd>{t.source}</dd>
          <dt>常见误区</dt>
          <dd>{t.pitfall}</dd>
        </dl>
      </div>

      <div className="den">
        <div className="den-rates">
          <h3>三个成功率，各管一件事</h3>
          {[
            { k: "pass", label: "评测通过率", v: r.pass_rate, note: "Agent 按规则办成（含规则内转人工）", use: "看模型能力" },
            { k: "auto", label: "自动解决率", v: r.auto_rate, note: "全程没有人工参与", use: "看能省多少人" },
            { k: "final", label: "最终业务成功率", v: r.final_rate, note: k ? `人工兜底后仍有 ${k} 单没办成` : "人工兜底后全部办成（假设）", use: "算每单成本" },
          ].map((x) => (
            <div key={x.k} className={`rate rate-${x.k}`}>
              <span className="rate-label">
                <b>{x.label}</b>
                <span>{x.note}</span>
              </span>
              <span className="rate-bar" aria-hidden="true">
                <i style={{ width: `${(x.v ?? 0) * 100}%` }} />
              </span>
              <span className="rate-v num">{pct(x.v)}</span>
              <span className="rate-use">{x.use}</span>
            </div>
          ))}
          <label className="den-slider">
            <span>
              假如人工兜底后仍有 <b className="num">{k}</b> 单没办成
            </span>
            <input type="range" min={0} max={maxOpen} step={1} value={k} onChange={(e) => setLeft(Number(e.target.value))} aria-valuetext={`${k} 单`} />
          </label>
          <p className="den-out">
            钱照花，没办成的单不进分母：{cny(b.total, { digits: 2 })} ÷ {b.n - k} 单 = <b className="num"><Num value={per ?? 0} format={(v) => cny(v, { digits: 2 })} duration={0.4} /></b>
            <span className="den-delta">{k ? `比全部办成时多 ${cny((per ?? 0) - (b.per_done ?? 0), { digits: 2 })}` : "本场景的假设"}</span>
          </p>
        </div>

        <div className="den-calibers">
          <h3>两个口径，给两类人看</h3>
          <div className="cal">
            <p className="cal-who">业务、财务</p>
            <p className="cal-f">全部花费 ÷ 最终办成的单数</p>
            <p className="cal-v num">{cny(b.per_done, { digits: 2 })}</p>
            <p className="cal-use">回答“办成一单花多少钱”，和纯人工 {cny(p.human_baseline, { digits: 0 })} 比 ROI</p>
          </div>
          <div className="cal">
            <p className="cal-who">研发</p>
            <p className="cal-f">模型费 ÷ Agent 办成的单数</p>
            <p className="cal-v num">{cny(fee / m.n_success, { digits: 2 })}</p>
            <p className="cal-use">比较模型、提示词、缓存策略的效率；不能拿去和人工比</p>
          </div>
          <More onClick={() => open(rulesDrawer(summary))}>七种办理结果怎么判、之后付什么</More>
        </div>
      </div>
      <Scope id="method" />
    </section>
  );
}
