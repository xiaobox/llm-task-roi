import { useState, type ReactNode } from "react";
import { roi } from "../lib/calc";
import { useJson } from "../lib/data";
import { cny, pct, signedPct, wan } from "../lib/format";
import type { Month, MonthDay, Summary } from "../lib/types";
import { ALERT_RULES, alertsOf, boardStats, exposureOf, partsOf, tilesOf } from "./board";
import { Icon } from "./icons";
import { useWidth } from "../lib/useWidth";
import { More, useDrawer, type DrawerContent } from "./Drawer";
import { Scope, SecHead, Tag } from "./ui";

const SIGNALS: [string, string][] = [
  ["工单关闭", "业务系统里这一单的状态"],
  ["7 天内没有再来", "同一客户、同一订单没有再次来访"],
  ["没有改单、退款差错和投诉", "有一项，就改判为没办成，并把之后的人工和赔偿记到这一单"],
  ["人工抽检", "每天抽一小部分，估计前几项漏掉的比例"],
];

function alertsDrawer(): DrawerContent {
  return {
    kicker: "上线 · 看板",
    title: "看板上放什么，什么情况报警",
    wide: true,
    body: (
      <div className="dw">
        <div className="dw-table-wrap">
          <table className="dw-table dw-wrap">
            <thead>
              <tr>
                <th>指标</th>
                <th>为什么看它</th>
                <th>报警条件</th>
                <th>报警后先查什么</th>
              </tr>
            </thead>
            <tbody>
              {ALERT_RULES.map((r) => (
                <tr key={r.id}>
                  <th>{r.name}</th>
                  <td>{r.why}</td>
                  <td>{r.when}</td>
                  <td>{r.first}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="dw-p">阈值是起步时的建议值，跑满一个月、有了自己的基线之后重新定。每次发布（换模型、改提示词、加工具）都打版本号记进每一次调用，新版本先放 5%–10% 的流量，等终值出来再决定放不放量。</p>
      </div>
    ),
  };
}

/* ---------- 小图 ---------- */

function Spark({ values, ref0, mark, w = 132, h = 34 }: { values: (number | null)[]; ref0?: number; mark?: number; w?: number; h?: number }) {
  const vs = values.filter((v): v is number => v !== null);
  const lo = Math.min(...vs, ref0 ?? Infinity);
  const hi = Math.max(...vs, ref0 ?? -Infinity);
  const x = (i: number) => 2 + (i / (values.length - 1)) * (w - 4);
  const y = (v: number) => h - 3 - ((v - lo) / (hi - lo || 1)) * (h - 6);
  let d = "";
  values.forEach((v, i) => {
    if (v === null) return;
    d += `${d && values[i - 1] !== null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  const lastI = values.length - 1 - [...values].reverse().findIndex((v) => v !== null);
  return (
    <svg className="sp" width={w} height={h} aria-hidden="true">
      {ref0 !== undefined && <line className="sp-ref" x1={0} x2={w} y1={y(ref0)} y2={y(ref0)} />}
      {mark !== undefined && <line className="sp-mark" x1={x(mark - 1) - (w - 4) / (values.length - 1) / 2} x2={x(mark - 1) - (w - 4) / (values.length - 1) / 2} y1={0} y2={h} />}
      <path d={d} />
      <circle cx={x(lastI)} cy={y(values[lastI]!)} r={2.8} />
    </svg>
  );
}

function Tile({ k, v, sub, spark, tone, badge }: { k: ReactNode; v: string; sub: ReactNode; spark?: ReactNode; tone?: "good" | "bad"; badge?: string }) {
  return (
    <div className={`db-tile${tone ? ` ${tone}` : ""}`}>
      <p className="db-k">
        {k}
        {badge && <span className="db-badge">{badge}</span>}
      </p>
      <div className="db-vrow">
        <p className="db-v num">{v}</p>
        {spark}
      </div>
      <p className="db-sub">{sub}</p>
    </div>
  );
}

/** 主图：每成功完成一单，按天拆成三段——模型费、当天就知道的人工、事后冒出来的；纯人工参考线、换模型、缓存事故；下面一条缓存命中率 */
function CostChart({ month, human, nameOf }: { month: Month; human: number; nameOf: (m: string) => string }) {
  const [ref, W] = useWidth<HTMLDivElement>(760);
  const [hover, setHover] = useState<number | null>(null);
  const days = month.days;
  const n = days.length;
  const narrow = W < 560;
  const M = { l: narrow ? 34 : 42, r: narrow ? 6 : 12, t: 30, b: 24 };
  const H = narrow ? 240 : 300;
  const H2 = 64;
  const iw = W - M.l - M.r;
  const step = iw / n;
  const bw = Math.max(4, step * 0.66);
  const x = (day: number) => M.l + (day - 0.5) * step;
  const yMax = Math.ceil((Math.max(human, ...days.map((d) => d.cpst_asof)) * 1.1) / 5) * 5;
  const y = (v: number) => M.t + (1 - v / yMax) * (H - M.t - M.b);
  const y2 = (v: number) => 6 + (1 - v) * (H2 - 20);
  const lastSettled = Math.max(...days.filter((d) => d.settled).map((d) => d.day));
  const inc = month.incident.days;
  const sw = month.switch.day;
  const ticks = Array.from({ length: yMax / 5 + 1 }, (_, i) => i * 5);
  const h = hover === null ? null : days[hover - 1];
  const hp = h ? partsOf(h) : null;
  const hit = (d: MonthDay, hh: number) => <rect key={d.day} className="mo-hit" x={x(d.day) - step / 2} y={0} width={step} height={hh} onMouseEnter={() => setHover(d.day)} onClick={() => setHover(d.day)} />;

  return (
    <div className="mo" ref={ref} onMouseLeave={() => setHover(null)}>
      <svg width={W} height={H} role="img" aria-label={`模拟的一个月：每成功完成一单按天拆成模型费、转人工、事后冒出来的三段；第 ${sw} 天换模型，第 ${inc.join("、")} 天缓存事故`}>
        <defs>
          <pattern id="mo-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="5" height="5" fill="var(--hot-3)" />
            <line x1="0" y1="0" x2="0" y2="5" stroke="var(--hot)" strokeWidth="2.4" />
          </pattern>
        </defs>
        <rect className="mo-open" x={x(lastSettled) + step / 2} y={M.t} width={x(n) + step / 2 - x(lastSettled) - step / 2} height={H - M.t - M.b} />
        {inc.length > 0 && <rect className="mo-inc" x={x(inc[0]) - step / 2} y={M.t} width={step * inc.length} height={H - M.t - M.b} />}
        {ticks.map((t) => (
          <g key={t}>
            <line className="mo-grid" x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} />
            <text className="mo-ty" x={M.l - 6} y={y(t) + 4}>
              ¥{t}
            </text>
          </g>
        ))}
        {days.map((d) => {
          const p = partsOf(d);
          const x0 = x(d.day) - bw / 2;
          const yF = y(p.fee);
          const yK = y(p.fee + p.known);
          const yL = y(p.total);
          return (
            <g key={d.day} className={hover === d.day ? "mo-bar on" : "mo-bar"}>
              <rect className="mo-seg-fee" x={x0} y={yF} width={bw} height={y(0) - yF} />
              <rect className="mo-seg-known" x={x0} y={yK} width={bw} height={yF - yK} />
              <rect className={d.settled ? "mo-seg-later" : "mo-seg-open"} x={x0} y={yL} width={bw} height={yK - yL} fill={d.settled ? undefined : "url(#mo-hatch)"} />
            </g>
          );
        })}
        <line className="mo-human" x1={M.l} x2={W - M.r} y1={y(human)} y2={y(human)} />
        <text className="mo-human-t" x={W - M.r - 4} y={y(human) - 6} textAnchor="end">
          纯人工 ¥{human}
        </text>
        <line className="mo-switch" x1={x(sw) - step / 2} x2={x(sw) - step / 2} y1={M.t - 20} y2={H - M.b} />
        <text className="mo-ann mo-ann-sw" x={x(sw) - step / 2 + 6} y={M.t - 10}>
          第 {sw} 天 换成 {nameOf(month.switch.to)}
        </text>
        {!narrow && (
          <text className="mo-ann mo-open-t" x={x(lastSettled) + step / 2 + 6} y={M.t + 14}>
            还在回填（{month.attribution_window_days} 天窗口）
          </text>
        )}
        {days.map((d) =>
          d.day % 5 === 0 || d.day === 1 ? (
            <text key={d.day} className="mo-tx" x={x(d.day)} y={H - 6}>
              {d.day}
            </text>
          ) : null,
        )}
        {h && <rect className="mo-cross-band" x={x(h.day) - step / 2} y={M.t} width={step} height={H - M.t - M.b} />}
        {days.map((d) => hit(d, H))}
      </svg>
      <svg width={W} height={H2} role="img" aria-label="缓存命中率" className="mo-hr">
        {inc.length > 0 && <rect className="mo-inc" x={x(inc[0]) - step / 2} y={2} width={step * inc.length} height={H2 - 16} />}
        <line className="mo-grid" x1={M.l} x2={W - M.r} y1={y2(1)} y2={y2(1)} />
        <line className="mo-grid" x1={M.l} x2={W - M.r} y1={y2(0)} y2={y2(0)} />
        <text className="mo-ty" x={M.l - 6} y={y2(1) + 4}>
          100%
        </text>
        <text className="mo-ty" x={M.l - 6} y={y2(0) + 4}>
          0
        </text>
        <path className="mo-hitline" d={days.map((d, i) => `${i ? "L" : "M"}${x(d.day).toFixed(1)},${y2(d.cache_hit_rate).toFixed(1)}`).join("")} />
        <text className="mo-lab" x={M.l + 6} y={y2(0) - 6}>
          缓存命中率
        </text>
        {inc.length > 0 && !narrow && (
          <text className="mo-ann mo-ann-hot" x={x(inc[inc.length - 1]) + step / 2 + 6} y={y2(0) - 6}>
            缓存事故
          </text>
        )}
        {h && <rect className="mo-cross-band" x={x(h.day) - step / 2} y={2} width={step} height={H2 - 16} />}
        {days.map((d) => hit(d, H2))}
      </svg>
      {h && hp && (
        <div className="mo-tip" style={{ left: Math.min(Math.max(x(h.day) - 115, 0), W - 240), top: 36 }} role="status">
          <p className="mo-tip-h">
            第 {h.day} 天 · {nameOf(h.model)}
            {h.incident ? " · 缓存事故" : ""}
          </p>
          <dl>
            <dt>{h.settled ? "终值" : "截至今天"}</dt>
            <dd className="num">{cny(hp.total, { digits: 2 })}</dd>
            <dt>　模型费</dt>
            <dd className="num">{cny(hp.fee, { digits: 3 })}</dd>
            <dt>　转人工（当天知道）</dt>
            <dd className="num">{cny(hp.known, { digits: 2 })}</dd>
            <dt>　事后冒出来的</dt>
            <dd className="num">{cny(hp.later, { digits: 2 })}</dd>
            <dt>当天初报</dt>
            <dd className="num">{cny(h.cpst_first, { digits: 2 })}</dd>
            <dt>对比纯人工 ROI</dt>
            <dd className="num">{signedPct(roi(hp.total, human))}</dd>
            <dt>缓存命中率</dt>
            <dd className="num">{pct(h.cache_hit_rate)}</dd>
          </dl>
          {!h.settled && <p className="mo-tip-n">还在 {month.attribution_window_days} 天窗口内，会继续上调</p>}
        </div>
      )}
    </div>
  );
}

/** 隐性失败在会话后第几天冒出来：已结算的天合计 */
function Exposure({ month }: { month: Month }) {
  const e = exposureOf(month);
  const max = Math.max(...e.counts);
  return (
    <div className="ex">
      <ol className="ex-bars">
        {e.counts.map((c, k) => (
          <li key={k}>
            <span className="ex-cum num">{Math.round(e.cum[k] * 100)}%</span>
            <i style={{ height: `${(c / max) * 100}%` }} className={k === e.half ? "half" : ""} />
            <b className="num">{k === 0 ? "当天" : `+${k}`}</b>
          </li>
        ))}
      </ol>
      <p className="ex-n">
        柱高是这一天冒出来的单数，柱顶是累计占比。当天收盘时只冒出 {Math.round(e.cum[0] * 100)}%，第 {e.half} 天累计过半，{month.attribution_window_days} 天冒全；所以终值要等 {month.attribution_window_days} 天。基于已结算的 {e.days} 天、{e.total.toLocaleString("en-US")} 单；真实的分布要用贵司的再来访和工单数据量出来。
      </p>
    </div>
  );
}

/** 第 07 节：线上怎么持续看这个数。一块看板（模拟数据）和三条读法 */
export function Observe({ summary }: { summary: Summary }) {
  const open = useDrawer();
  const m = useJson<Month>("month.json");
  const human = summary.params.human_baseline.value;
  const nameOf = (model: string) => summary.models.find((x) => x.model === model)?.name ?? model;

  return (
    <section className="sec sec-observe" id="observe" aria-labelledby="observe-t">
      <SecHead id="observe" tags={<Tag kind="sim">看板为模拟数据</Tag>} />
      <p className="db-pre">数据从哪来、各部件怎么接，见 06 技术方案。下面是这块看板上线一个月后的样子：站在第 30 天收盘时看。</p>
      {m.status === "ready" ? <Board month={m.data} human={human} nameOf={nameOf} open={() => open(alertsDrawer())} /> : <div className="mo-wait">{m.status === "error" ? m.message : "读取看板数据…"}</div>}
      <Scope id="observe" />
    </section>
  );
}

function Board({ month, human, nameOf, open }: { month: Month; human: number; nameOf: (m: string) => string; open: () => void }) {
  const s = boardStats(month, human);
  const t = tilesOf(month, human);
  const feed = alertsOf(month, human);
  const days = month.days;
  const uncovered = ALERT_RULES.filter((r) => !r.covered);
  const change7 = t.final7 / t.final7Prev - 1;

  return (
    <>
      <div className="db" role="group" aria-label="看板（模拟数据）">
        <header className="db-top">
          <p className="db-name">
            <Icon name="plane" size={16} />
            航司售后客服 Agent · 单个成功任务 ROI 看板
          </p>
          <p className="db-meta">
            第 {s.today} 天收盘 · 已结算到第 {s.lastSettled} 天 · 当前模型 {nameOf(t.today.model)}
            <span className="db-sim">模拟数据</span>
          </p>
        </header>

        <div className="db-kpis">
          <Tile
            k={`每成功完成一单 · 第 ${t.range7[0]}–${t.range7[1]} 天（已结算）`}
            v={cny(t.final7, { digits: 2 })}
            tone={t.final7 < human ? "good" : "bad"}
            sub={
              <>
                比前 7 天 <b className={change7 < 0 ? "good" : "bad"}>{signedPct(change7)}</b> · ROI {signedPct(roi(t.final7, human))}
              </>
            }
            spark={<Spark values={days.map((d) => (d.settled ? d.cpst_final : null))} ref0={human} mark={month.switch.day} />}
          />
          <Tile k={`今天初报 · 第 ${s.today} 天`} badge="回填中" v={cny(t.today.cpst_first, { digits: 2 })} sub={<>截至今天 {cny(t.today.cpst_asof, { digits: 2 })}，{month.attribution_window_days} 天后才有终值</>} spark={<Spark values={days.map((d) => d.cpst_first)} mark={month.switch.day} />} />
          <Tile k="今天每单模型费" v={cny(t.today.model_cost_per_task, { digits: 3 })} sub={<>缓存命中率 {pct(t.today.cache_hit_rate)}</>} spark={<Spark values={days.map((d) => d.model_cost_per_task)} mark={month.switch.day} />} />
          <Tile
            k={`已结算 ${t.settledDays} 天 · 比纯人工`}
            v={`${t.net < 0 ? "多花 " : "省下 "}${wan(Math.abs(t.net))}`}
            tone={t.net < 0 ? "bad" : "good"}
            sub={
              <>
                前 {month.switch.day - 1} 天每单高于纯人工；换模型后每天省约 <b className="good">{cny(t.netAfterPerDay, { digits: 0 })}</b>
              </>
            }
          />
        </div>

        <div className="db-main">
          <section className="db-panel db-chart">
            <h3 className="db-h">每成功完成一单，按天拆成三段</h3>
            <p className="db-legend" aria-hidden="true">
              <span>
                <i className="lg-fee" />
                模型费
              </span>
              <span>
                <i className="lg-known" />
                转人工（当天就知道）
              </span>
              <span>
                <i className="lg-later" />
                返工、赔偿、再次来访（事后冒出来）
              </span>
              <span>
                <i className="lg-open" />
                还在回填
              </span>
              <span>
                <i className="lg-human" />
                纯人工
              </span>
            </p>
            <CostChart month={month} human={human} nameOf={nameOf} />
            <p className="db-note">灰色顶端就是当天初报；整根柱子是回填后的终值。悬停看每一天。</p>
          </section>
          <aside className="db-panel db-feed">
            <h3 className="db-h">报警与发布</h3>
            <ol>
              {feed.map((f) => (
                <li key={`${f.kind}${f.at}${f.rule ?? ""}`} className={`fd-${f.kind}`}>
                  <p className="fd-at num">{f.span ? `第 ${f.span[0]}–${f.span[1]} 天` : `第 ${f.at} 天`}</p>
                  <p className="fd-t">{f.title}</p>
                  <p className="fd-d">{f.detail}</p>
                  {f.first && <p className="fd-f">先查：{f.first}</p>}
                </li>
              ))}
            </ol>
            <p className="fd-un">
              另有 {uncovered.length} 条规则这份模拟数据算不了：{uncovered.map((r) => r.name.replace(/（.*）/, "")).join("、")}。
            </p>
            <More onClick={open}>全部 {ALERT_RULES.length} 条报警规则</More>
          </aside>
        </div>

        <div className="db-row">
          <section className="db-panel">
            <h3 className="db-h">隐性失败在会话后第几天冒出来</h3>
            <Exposure month={month} />
          </section>
          <section className="db-panel">
            <h3 className="db-h">线上没有标准答案，“办成”看四个业务信号</h3>
            <ul className="db-sig">
              {SIGNALS.map(([a, b]) => (
                <li key={a}>
                  <b>{a}</b>
                  <span>{b}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      <ol className="rd">
        <li>
          <span className="num">1</span>
          <h3>当天的初报会严重偏低</h3>
          <p>
            初报把当天正常结束的会话都算办成。前 {month.switch.day - 1} 天，初报平均 {cny(s.firstB, { digits: 2 })}，回填后的终值是 {cny(s.finalB, { digits: 2 })}，差的是之后几天才冒出来的返工、赔偿和再次来访。所以看板两个值并排给，拿终值和财务对。
          </p>
        </li>
        <li>
          <span className="num">2</span>
          <h3>换模型值不值，等终值</h3>
          <p>
            第 {month.switch.day} 天换成 {nameOf(month.switch.to)}，每单模型费从 {cny(s.feeB, { digits: 3 })} 涨到 {cny(s.feeA, { digits: 3 })}，只看账单是涨价；终值从 {cny(s.finalB, { digits: 2 })} 降到 {cny(s.cAfter, { digits: 2 })}，ROI 从 {signedPct(s.roiB)} 到 {signedPct(s.roiA)}，按日均量每月少花约 {wan(s.monthlySaving)}。
          </p>
        </li>
        <li>
          <span className="num">3</span>
          <h3>缓存事故要单独报警</h3>
          <p>
            第 {s.incDays.join("、")} 天命中率从 {pct(s.hitRef)} 掉到 {pct(s.hitInc)}，每单模型费从 {cny(s.feeRef, { digits: 3 })} 涨到 {cny(s.feeInc, { digits: 3 })}，两天多花约 {cny(s.extra, { digits: 0 })}；同期终值 {cny(s.cRef, { digits: 2 })} 对 {cny(s.cInc, { digits: 2 })}，在总成本曲线上看不出来。
          </p>
        </li>
      </ol>
    </>
  );
}
