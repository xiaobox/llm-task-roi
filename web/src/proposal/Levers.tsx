import { useState, type MouseEvent } from "react";
import { cpst, errorCostLine, intercept } from "../lib/calc";
import { useWidth } from "../lib/useWidth";
import { Icon, RULE_ICON } from "./icons";
import { useJson } from "../lib/data";
import { cny, wan } from "../lib/format";
import type { GuardRun, ModelSummary, Params, Row, Summary, TaskSummary } from "../lib/types";
import { More, useDrawer, type DrawerContent } from "./Drawer";
import { taskDrawer } from "./drawers";
import { paramsOf } from "./Method";
import { Scope, SecHead, Tag } from "./ui";

/** 规则校验拦下的单：改单前转人工，返工和赔偿换成一次人工；误拦的自动办结单多付一次人工。任务编号即行号（0–49） */
export function guardedRows(m: ModelSummary, g: GuardRun): Row[] {
  const rows = intercept(m.rows, g.caught.map((c) => Number(c.id)));
  const fb = new Set(g.false_block.filter((f) => f.outcome === "resolved").map((f) => Number(f.id)));
  return rows.map(([o, c], i): Row => (fb.has(i) ? ["unneeded_handoff", c] : [o, c]));
}

/** 只查不改：要改单的单（标准答案要改、或 Agent 实际改了的）都在改之前转人工，按“转人工、结果无误”计 */
export function readonlyRows(m: ModelSummary, g: GuardRun): Row[] {
  const ro = new Set(g.readonly.map(Number));
  return m.rows.map(([o, c], i): Row => (ro.has(i) ? ["correct_handoff", c] : [o, c]));
}

const money = (v: number) => cny(v, { digits: v > 0 && v < 0.01 ? 3 : 2 });

interface Lever {
  key: string;
  name: string;
  how: string;
  after: number | null;
  data: Row[] | null;
  basis: "real" | "whatif";
  note: string;
}

function leversOf(m: ModelSummary, all: ModelSummary[], g: GuardRun, p: Params): { base: number; rows: Lever[] } {
  const base = cpst(m.rows, p).per_done ?? 0;
  const disc = cpst(m.rows, { ...p, discount: p.discount * 0.9 }).per_done ?? 0;
  const gRows = guardedRows(m, g);
  const guard = cpst(gRows, p).per_done ?? 0;
  const roRows = readonlyRows(m, g);
  const ro = cpst(roRows, p).per_done ?? 0;
  const best = all.filter((x) => x.run !== m.run).map((x) => ({ x, v: cpst(x.rows, p).per_done ?? Infinity })).sort((a, b) => a.v - b.v)[0];
  const better = best && best.v < base ? best : null;
  const wrong = m.outcomes.wrong_action;
  const feeDelta = better ? (better.x.model_cost.paid - m.model_cost.paid) / m.n : 0;
  return {
    base,
    rows: [
      { key: "disc", name: "模型降价 10%", how: "谈下一成折扣", after: disc, data: m.rows, basis: "real", note: `模型费每单 ${money((m.model_cost.paid * p.discount) / m.n)}，降一成省的就是它的一成` },
      {
        key: "guard",
        name: "改单前加规则校验",
        how: "把政策写成规则，不满足就转人工",
        after: guard,
        data: gRows,
        basis: "whatif",
        note: g.caught.length ? `${wrong} 单办错里拦下 ${g.caught.length} 单，每单改付一次人工；误拦 ${g.false_block.length} 单` : `${wrong} 单办错都不违反这几条规则，一单也拦不下`,
      },
      {
        key: "ro",
        name: "只查不改",
        how: "要改单的都转人工",
        after: ro,
        data: roRows,
        basis: "whatif",
        note: `要改单的 ${g.readonly.length} 单转人工，其余 ${m.rows.length - g.readonly.length} 单（咨询、按政策拒办）Agent 照常办完；不再有办错`,
      },
      better
        ? { key: "switch", name: `换成 ${better.x.name}`, how: "同一批 50 单实测", after: better.v, data: better.x.rows, basis: "real", note: `模型费每单${feeDelta >= 0 ? "多" : "少"} ${money(Math.abs(feeDelta))}，办错从 ${wrong} 单降到 ${better.x.outcomes.wrong_action} 单` }
        : { key: "switch", name: "换模型", how: "同一批 50 单实测", after: null, data: null, basis: "real", note: `${m.name} 已是三个模型里最低的` },
    ],
  };
}

const MISSED: Record<"args" | "incomplete", string> = { args: "改的内容不对", incomplete: "没做全" };

function rulesDrawer(s: Summary, run: string): DrawerContent {
  const g = s.guard.runs[run];
  const name = s.models.find((m) => m.run === run)?.name ?? run;
  return {
    kicker: "推演 · 改单前规则校验",
    title: "七条规则，都摘自政策里“接口不检查、Agent 必须自己确认”的部分",
    body: (
      <div className="dw">
        <p className="dw-p">
          规则只看订单、客户资料、航班状态和写操作的参数，不看对话。重放时，订单和客户资料取 Agent 写之前最后一次读到的结果，航班状态取评测环境的航班库。{name} 的 {g.writes} 次写操作里拦下 {g.blocks} 次。
        </p>
        <ol className="gr-rules">
          {s.guard.rules.map((r) => (
            <li key={r.id}>
              <p className="gr-rule-h">
                <b>
                  {RULE_ICON[r.id] && <Icon name={RULE_ICON[r.id]} size={18} />}
                  {r.name}
                </b>
                <span className="num">{g.fired[r.id] ? `拦下 ${g.fired[r.id]} 次` : "未触发"}</span>
              </p>
              <p>{r.text}</p>
              <p className="gr-policy" lang="en">
                {r.policy}
              </p>
            </li>
          ))}
        </ol>
        <p className="dw-p">“有保险、要看取消理由”的取消，规则判断不了，放行并单列。</p>
      </div>
    ),
  };
}

/** 第 05 节：三种改法每单能省多少；规则校验在实测写操作上的重放；换成您的数 */
export function Levers({ summary }: { summary: Summary }) {
  const open = useDrawer();
  const p = paramsOf(summary);
  const [run, setRun] = useState("air-zh-v32");
  const m = summary.models.find((x) => x.run === run)!;
  const g = summary.guard.runs[run];
  const { base, rows } = leversOf(m, summary.models, g, p);
  const max = Math.max(base, p.human_baseline) * 1.04;
  const tasks = useJson<TaskSummary[]>(`tasks/${run}.json`);
  const purpose = (id: string) => (tasks.status === "ready" ? tasks.data.find((t) => t.id === id)?.purpose : undefined) ?? "";

  const [mine, setMine] = useState({ human: p.human_baseline, wrong: p.rework_cost + p.compensation, volume: 30000 });
  const mp: Params = { ...p, handoff_cost: mine.human, rework_cost: mine.wrong, compensation: 0, human_baseline: mine.human };
  const mineRows = leversOf(m, summary.models, g, mp);
  const scen = [
    { k: "now", label: "现在", v: mineRows.base },
    ...mineRows.rows.filter((r) => r.key !== "disc" && r.after !== null).map((r) => ({ k: r.key, label: r.name, v: r.after! })),
  ];

  const buckets = [
    { k: "caught", title: "规则拦得下", items: g.caught.map((c) => ({ id: c.id, tag: summary.guard.rules.find((r) => r.id === c.rule)?.name ?? c.rule, icon: RULE_ICON[c.rule] })) },
    { k: "semantic", title: "要看取消理由", items: g.semantic.map((c) => ({ id: c.id, tag: "有保险", icon: RULE_ICON.cancel })) },
    { k: "missed", title: "规则拦不住", items: g.missed.map((c) => ({ id: c.id, tag: MISSED[c.kind], icon: undefined })) },
  ].filter((b) => b.items.length);

  return (
    <section className="sec sec-levers" id="levers" aria-labelledby="levers-t">
      <SecHead id="levers" tags={<><Tag kind="real">降价、换模型为实测</Tag><Tag kind="whatif">规则校验为推演</Tag></>} />

      <div className="fx-bar">
        <div className="tabs" role="tablist" aria-label="切换模型">
          {summary.models.map((mm) => (
            <button key={mm.run} role="tab" aria-selected={mm.run === run} className={mm.run === run ? "on" : ""} onClick={() => setRun(mm.run)}>
              {mm.name}
            </button>
          ))}
        </div>
      </div>

      <figure className="lv" aria-label={`${m.name} 每成功完成一单 ${money(base)}，几种改法各能降到多少`}>
        <p className="lv-legend" aria-hidden="true">
          <span><i className="sw sw-fee" />模型费</span>
          <span><i className="sw sw-hand" />人工接手</span>
          <span><i className="sw sw-err" />办错：返工和赔偿</span>
          <span><i className="sw sw-human" />纯人工办一单</span>
        </p>
        {[{ key: "base", name: "现在", how: <>{m.name} · 每成功完成一单</>, after: base, data: m.rows as Row[] | null, note: "" }, ...rows.map((r) => ({ ...r, how: <>{r.how} <Tag kind={r.basis} /></> }))].map((r) => {
          const pp = r.key === "disc" ? { ...p, discount: p.discount * 0.9 } : p;
          const bd = r.data ? cpst(r.data, pp) : null;
          const seg = bd ? [
            ["fee", (bd.model_on_success + bd.model_on_failure) / bd.n],
            ["hand", (bd.handoff_planned + bd.handoff_failure) / bd.n],
            ["err", (bd.rework + bd.compensation) / bd.n],
          ] as const : [];
          let x = 0;
          return (
            <div key={r.key} className={`lv-row lv-${r.key}${r.after === null ? " lv-na" : ""}`}>
              <p className="lv-name">
                <b>{r.name}</b>
                <span>{r.how}</span>
              </p>
              <div className="lv-track">
                {seg.map(([k, v]) => {
                  const el = <i key={k} className={`lv-seg lv-${k}`} style={{ left: `${(x / max) * 100}%`, width: `${(v / max) * 100}%` }} />;
                  x += v;
                  return el;
                })}
                {r.key !== "base" && r.after !== null && <i className="lv-cut" style={{ left: `${(r.after / max) * 100}%`, width: `${(Math.max(0, base - r.after) / max) * 100}%` }} />}
                <span className="lv-human" style={{ left: `${(p.human_baseline / max) * 100}%` }}>{r.key === "base" && <em>纯人工 {cny(p.human_baseline, { digits: 0 })}</em>}</span>
              </div>
              <p className="lv-val">
                {r.after === null ? (
                  <span className="lv-none">—</span>
                ) : r.key === "base" ? (
                  <b className="num">{money(base)}</b>
                ) : (
                  <>
                    <b className="num lv-save">省 {money(Math.max(0, base - r.after))}</b>
                    <span className="num">→ {money(r.after)}</span>
                  </>
                )}
              </p>
              {r.note && <p className="lv-note">{r.note}</p>}
            </div>
          );
        })}
      </figure>

      <ErrorCost m={m} all={summary.models} g={g} p={p} mine={mine} setMine={setMine} scen={scen} guardRuns={summary.guard.runs} />

      <div className="gr">
        <div className="gr-head">
          <h3>
            {m.name} 办错的 {m.outcomes.wrong_action} 单，逐单过一遍规则
          </h3>
          <p>
            政策原文写明，取消资格、基础经济舱能不能改、支付方式这几条“接口不检查，Agent 必须自己确认”。把它们写成规则，放在每一次写操作之前，不满足就不执行、转人工。下面是在实测的 {g.writes} 次写操作上重放的结果。
          </p>
          <More onClick={() => open(rulesDrawer(summary, run))}>七条规则和政策原文</More>
        </div>
        <div className={`gr-buckets gr-n${buckets.length}`}>
          {buckets.map((b) => (
            <div key={b.k} className={`gr-bucket gr-${b.k}`}>
              <p className="gr-bh">
                <b>{b.title}</b>
                <span className="num">{b.items.length} 单</span>
              </p>
              <ul>
                {b.items.map((it) => (
                  <li key={it.id}>
                    <button onClick={() => open(taskDrawer(run, m.name, it.id))} aria-label={`第 ${it.id} 单：${purpose(it.id)}`}>
                      <span className="gr-id num">#{it.id}</span>
                      <span className="gr-tag">
                        {it.icon && <Icon name={it.icon} size={14} />}
                        {it.tag}
                      </span>
                      <span className="gr-p">{purpose(it.id)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="gr-foot">
          {g.handoff_block.length > 0 && (
            <>
              另有 {g.handoff_block.length} 单（{g.handoff_block.map((x) => `#${x.id}`).join("、")}）Agent 先做了不该做的取消、随后转人工，账上按人工接手计；规则同样会拦下那次取消。
            </>
          )}
          三个模型共 {Object.values(summary.guard.runs).reduce((a, r) => a + r.writes, 0)} 次写操作，误拦办对的单 {Object.values(summary.guard.runs).reduce((a, r) => a + r.false_block.length, 0)} 次。
          {g.missed.length > 0 && <> “规则拦不住”的单，每一步都合规，错在改了不该改的、或者该做的没做全，要靠换模型、改提示词，或在写之前把改动念给客户确认。</>}
        </p>
      </div>

      <Scope id="levers" />
    </section>
  );
}

type Mine = { human: number; wrong: number; volume: number };
const XMAX = 150;
const pctx = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;

/** 05 的主图：办错一单的代价越高，每种做法的每单成本怎么变；右边换成您的数 */
function ErrorCost(props: {
  m: ModelSummary;
  all: ModelSummary[];
  g: GuardRun;
  p: Params;
  mine: Mine;
  setMine: (f: (o: Mine) => Mine) => void;
  scen: { k: string; label: string; v: number }[];
  guardRuns: Record<string, GuardRun>;
}) {
  const { m, all, g, p, mine, setMine, scen, guardRuns } = props;
  const H = mine.human;
  const pp: Params = { ...p, handoff_cost: H, human_baseline: H };
  const now = errorCostLine(m.rows, pp);
  const ro = errorCostLine(readonlyRows(m, g), pp);
  const other = all.filter((x) => x.run !== m.run).map((x) => ({ x, l: errorCostLine(x.rows, pp) })).sort((a, b) => a.l.b - b.l.b)[0];
  const lines = [
    { k: "now", label: "现在：自己改单", l: now },
    ...(g.caught.length ? [{ k: "guard", label: "加规则校验", l: errorCostLine(guardedRows(m, g), pp) }] : []),
    { k: "ro", label: "只查不改", l: ro },
    ...(other && other.l.b < now.b ? [{ k: "switch", label: `换成 ${other.x.name}`, l: other.l }] : []),
  ];
  const be = now.breakeven(H);
  const roCross = now.b > 0 ? (ro.a - now.a) / now.b : null;
  const maxRate = mine.wrong > 0 ? Math.max(0, (H - now.a) / mine.wrong) : null;

  return (
    <div className="ec">
      <div className="ec-head">
        <h3>办错一单的代价越高，越不该让 Agent 自己改单</h3>
        <p>
          横轴是办错一单的代价（返工加赔偿），纵轴是每成功完成一单。自己改单的那条线，斜率就是办错率：{m.name} 50 单里办错 {m.outcomes.wrong_action} 单，代价每涨 ¥10，每单成本涨 {cny(now.b * 10, { digits: 2 })}。
        </p>
      </div>
      <div className="ec-grid">
        <div className="ec-main">
          <ErrorChart lines={lines} human={H} w={mine.wrong} be={be} onPick={(w) => setMine((o) => ({ ...o, wrong: w }))} />
          <ul className="ec-says">
            <li className="ec-hot">
              {be === null ? <>{m.name} 没有办错，代价多高都不影响它。</> : be <= 0 ? <>不管代价多少，{m.name} 自己改单都不如纯人工。</> : <>代价超过 <b className="num">{cny(be, { digits: 1 })}</b>，{m.name} 自己改单就不如纯人工{maxRate !== null && (now.b > maxRate ? <>；按您填的 {cny(mine.wrong, { digits: 0 })}，办错率要从 {pctx(now.b)} 降到 <b className="num">{pctx(maxRate)}</b> 以下才划算</> : <>；按您填的 {cny(mine.wrong, { digits: 0 })}，办错率在 <b className="num">{pctx(maxRate)}</b> 以下就划算，现在是 {pctx(now.b)}</>)}。</>}
            </li>
            <li className="ec-ro">
              只查不改是一条平线：要改单的 {g.readonly.length} 单在改之前转人工，其余 {m.rows.length - g.readonly.length} 单（咨询、按政策拒办）由 Agent 办完，每单 <b className="num">{cny(ro.a, { digits: 2 })}</b>，和办错代价无关
              {roCross !== null && roCross > 0 && <>；代价超过 {cny(roCross, { digits: 1 })}，它就比自己改单省</>}。
            </li>
            <li>所以答案不是不用 Agent，而是先只查不改；哪一类改单实测的办错率降到上面那条线以下，再放开那一类。</li>
          </ul>
        </div>
        <div className="ec-side">
          <h4>换成您的数</h4>
          {(
            [
              ["human", "人工办一单", "元"],
              ["wrong", "办错一单的代价（返工加赔偿）", "元"],
              ["volume", "每月单量", "单"],
            ] as const
          ).map(([k, label, unit]) => (
            <label key={k} className="yo-field">
              <span>{label}</span>
              <span className="yo-input">
                <input type="number" inputMode="decimal" min={0} value={mine[k]} onChange={(e) => setMine((o) => ({ ...o, [k]: Math.max(0, Number(e.target.value) || 0) }))} />
                <small>{unit}</small>
              </span>
            </label>
          ))}
          <table className="yo-out">
            <thead>
              <tr>
                <th />
                <th className="r">每成功完成一单</th>
                <th className="r">每月比纯人工</th>
              </tr>
            </thead>
            <tbody>
              {scen.map((s) => {
                const save = (mine.human - s.v) * mine.volume;
                return (
                  <tr key={s.k}>
                    <th>{s.label}</th>
                    <td className="r num">{money(s.v)}</td>
                    <td className={`r num ${save < 0 ? "neg" : "pos"}`}>
                      {save >= 0 ? "省 " : "多花 "}
                      {wan(Math.abs(save))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="yo-fine">按 {m.name} 实测 50 单的结果分布计算；转人工一单按“人工办一单”计。点图上任一处，也能改办错的代价。</p>
        </div>
      </div>
      <table className="ec-models">
        <thead>
          <tr>
            <th>三个模型（人工一单 {cny(H, { digits: 0 })}）</th>
            <th className="r">办错率</th>
            <th className="r">自己改单，代价超过多少就不如人工</th>
            <th className="r">只查不改，每单</th>
          </tr>
        </thead>
        <tbody>
          {all.map((x) => {
            const l = errorCostLine(x.rows, pp);
            const b = l.breakeven(H);
            const r = errorCostLine(readonlyRows(x, guardRuns[x.run]), pp).a;
            return (
              <tr key={x.run} className={x.run === m.run ? "on" : undefined}>
                <th>{x.name}</th>
                <td className="r num">{pctx(l.b)}</td>
                <td className="r num">{b === null ? "—" : b <= 0 ? "任何代价" : cny(b, { digits: 1 })}</td>
                <td className="r num">{cny(r, { digits: 2 })}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const LINE_STYLE: Record<string, { stroke: string; width: number; dash?: string }> = {
  // 自己改单这条线的斜率就是办错率，用红；两种改法用点缀色，实线、虚线区分
  now: { stroke: "var(--hot)", width: 3 },
  guard: { stroke: "var(--acc)", width: 3 },
  ro: { stroke: "var(--acc)", width: 3, dash: "8 5" },
  switch: { stroke: "var(--ink-3)", width: 2 },
};

function ErrorChart({ lines, human, w, be, onPick }: { lines: { k: string; label: string; l: { a: number; b: number } }[]; human: number; w: number; be: number | null; onPick: (w: number) => void }) {
  const [ref, W] = useWidth<HTMLDivElement>(760);
  const [hover, setHover] = useState<number | null>(null);
  const narrow = W < 560;
  const Hh = narrow ? 270 : 340;
  const m = { l: 44, r: narrow ? 14 : 150, t: 28, b: 40 };
  const top = Math.max(human * 1.4, ...lines.map((x) => x.l.a + x.l.b * XMAX));
  const step = top > 40 ? 10 : 5;
  const ymax = Math.ceil(top / step) * step;
  const X = (v: number) => m.l + (v / XMAX) * (W - m.l - m.r);
  const Y = (v: number) => m.t + (1 - Math.min(v, ymax) / ymax) * (Hh - m.t - m.b);
  const wc = Math.min(Math.max(w, 0), XMAX);
  // 末端标签：按末端高度排开，至少隔 17px
  const ends = [...lines.map((x) => ({ k: x.k, label: x.label, y: Y(x.l.a + x.l.b * XMAX) })), { k: "human", label: `纯人工 ¥${human}`, y: Y(human) }].sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 17);
  const pick = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const v = ((e.clientX - r.left - m.l) / (W - m.l - m.r)) * XMAX;
    return v < 0 || v > XMAX ? null : Math.round(v);
  };
  const hv = hover ?? null;
  return (
    <div className="ec-fig" ref={ref}>
      {narrow && (
        <p className="ec-legend" aria-hidden="true">
          {lines.map((x) => (
            <span key={x.k}>
              <svg width="22" height="10">
                <line x1="0" x2="22" y1="5" y2="5" stroke={LINE_STYLE[x.k].stroke} strokeWidth={LINE_STYLE[x.k].width} strokeDasharray={LINE_STYLE[x.k].dash} />
              </svg>
              {x.label}
            </span>
          ))}
        </p>
      )}
      <svg
        width={W}
        height={Hh}
        role="img"
        aria-label={`办错一单的代价从 ¥0 到 ¥${XMAX}，各种做法每成功完成一单的成本；纯人工 ¥${human}`}
        onPointerMove={(e) => setHover(pick(e))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => {
          const v = pick(e);
          if (v !== null) onPick(v);
        }}
      >
        <defs>
          <clipPath id="ec-clip">
            <rect x={m.l} y={m.t - 2} width={W - m.l - m.r} height={Hh - m.t - m.b + 2} />
          </clipPath>
        </defs>
        {Array.from({ length: ymax / step + 1 }, (_, i) => i * step).map((v) => (
          <g key={v}>
            <line x1={m.l} x2={W - m.r} y1={Y(v)} y2={Y(v)} className="ec-gl" />
            <text x={m.l - 8} y={Y(v)} className="ec-tick" textAnchor="end" dominantBaseline="central">
              ¥{v}
            </text>
          </g>
        ))}
        {[0, 25, 50, 75, 100, 125, 150].map((v) => (
          <text key={v} x={X(v)} y={Hh - m.b + 18} className="ec-tick" textAnchor="middle">
            ¥{v}
          </text>
        ))}
        <text x={m.l} y={14} className="ec-axis">每成功完成一单</text>
        <text x={W - m.r} y={Hh - 4} className="ec-axis" textAnchor="end">
          办错一单的代价 →
        </text>
        <line x1={m.l} x2={W - m.r} y1={Y(human)} y2={Y(human)} className="ec-human" />
        {narrow && (
          <text x={W - m.r} y={Y(human) - 7} className="ec-hl" textAnchor="end">
            纯人工 ¥{human}
          </text>
        )}
        <g clipPath="url(#ec-clip)">
          {lines.map((x) => {
            const s = LINE_STYLE[x.k];
            return <line key={x.k} x1={X(0)} x2={X(XMAX)} y1={Y(x.l.a)} y2={Y(x.l.a + x.l.b * XMAX)} stroke={s.stroke} strokeWidth={s.width} strokeDasharray={s.dash} strokeLinecap="round" />;
          })}
        </g>
        {be !== null && be > 0 && be < XMAX && (
          <g>
            <line x1={X(be)} x2={X(be)} y1={Y(human)} y2={Hh - m.b} className="ec-be" />
            <circle cx={X(be)} cy={Y(human)} r={6} className="ec-be-dot" />
            <text x={X(be) + 6} y={Hh - m.b - 8} className="ec-be-t">
              ¥{be.toFixed(1)} 起不如人工
            </text>
          </g>
        )}
        <line x1={X(wc)} x2={X(wc)} y1={m.t - 6} y2={Hh - m.b} className="ec-mark" />
        <text x={X(wc)} y={m.t - 10} className="ec-mark-t" textAnchor={X(wc) > W - m.r - 60 ? "end" : "middle"}>
          您填的 ¥{w}
        </text>
        {lines.map((x) => {
          const v = x.l.a + x.l.b * wc;
          return v <= ymax ? <circle key={x.k} cx={X(wc)} cy={Y(v)} r={5} fill={LINE_STYLE[x.k].stroke} className="ec-dot" /> : null;
        })}
        {!narrow &&
          ends.map((e) => {
            const s = LINE_STYLE[e.k];
            return (
              <g key={e.k} transform={`translate(${W - m.r + 8},${e.y})`}>
                {s ? <line x1={0} x2={16} y1={0} y2={0} stroke={s.stroke} strokeWidth={s.width} strokeDasharray={s.dash} /> : <line x1={0} x2={16} y1={0} y2={0} className="ec-human" />}
                <text x={22} y={0} className="ec-end" dominantBaseline="central">
                  {e.label}
                </text>
              </g>
            );
          })}
        {hv !== null && <line x1={X(hv)} x2={X(hv)} y1={m.t} y2={Hh - m.b} className="ec-cross" />}
      </svg>
      {hv !== null && (
        <div className="ec-tip" style={{ left: Math.min(X(hv) + 12, W - 190), top: m.t + 4 }}>
          <b>办错一单 ¥{hv}</b>
          {lines.map((x) => (
            <span key={x.k}>
              <i style={{ background: LINE_STYLE[x.k].stroke }} />
              {x.label} <em className="num">{cny(x.l.a + x.l.b * hv, { digits: 2 })}</em>
            </span>
          ))}
          <span>
            <i className="ec-tip-h" />
            纯人工 <em className="num">{cny(human, { digits: 2 })}</em>
          </span>
        </div>
      )}
    </div>
  );
}
