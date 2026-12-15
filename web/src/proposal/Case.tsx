import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useJson } from "../lib/data";
import { cny, int } from "../lib/format";
import type { CallDetail, Summary, TaskDetail } from "../lib/types";
import { CASE_ID, CASE_REFUND, CASE_RUN, MOMENTS, type Line } from "./caseScript";
import { More, useDrawer } from "./Drawer";
import { taskDrawer } from "./drawers";
import { Num, Scope, SecHead, Tag } from "./ui";
import { Ticket } from "./Ticket";

const yuan = (v: number, d: number) => `¥${v.toFixed(d)}`;

/** 把原话里要标出来的子串包起来；hot 的是这一单办错的地方 */
function marked(text: string, line: Line): ReactNode {
  const keys = [...(line.marks ?? []).map((k) => ({ k, hot: false })), ...(line.hot ?? []).map((k) => ({ k, hot: true }))];
  const out: ReactNode[] = [];
  let rest = text;
  let n = 0;
  while (rest) {
    let best: { i: number; k: string; hot: boolean } | null = null;
    for (const m of keys) {
      const i = rest.indexOf(m.k);
      if (i >= 0 && (!best || i < best.i)) best = { i, ...m };
    }
    if (!best) {
      out.push(rest);
      break;
    }
    if (best.i) out.push(rest.slice(0, best.i));
    out.push(
      <mark key={n++} className={best.hot ? "hot" : undefined}>
        {best.k}
      </mark>,
    );
    rest = rest.slice(best.i + best.k.length);
  }
  return out;
}

/**
 * 第 02 节：放大到一单。左边是这一单的四个关键时刻（原话），右边钉住这一单的每一次模型调用：
 * 读到哪一刻，调用就亮到哪儿，模型费跟着累加；最后算这一单的账，和它对整批的影响。
 */
export function Case({ summary }: { summary: Summary }) {
  const t = useJson<TaskDetail>(`task/${CASE_RUN}/${CASE_ID}.json`);
  const open = useDrawer();
  const model = summary.models.find((m) => m.run === CASE_RUN)!;
  const p = summary.params;
  const [step, setStep] = useState(-1);
  const [picked, setPicked] = useState<number | null>(null);
  const list = useRef<HTMLOListElement>(null);

  // 读到第几刻：哪一刻的顶部越过视口中线，就算读到了哪一刻
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    // 各刻的位置只在尺寸变化时量一次；滚动时只做比较，不读布局
    let marks: [number, number][] = [];
    const measure = () => {
      marks = [...el.querySelectorAll<HTMLElement>("[data-step]")].map((li) => [li.getBoundingClientRect().top + window.scrollY, Number(li.dataset.step)]);
    };
    let raf = 0;
    const update = () => {
      raf = 0;
      const line = window.scrollY + window.innerHeight * 0.55;
      let s = -1;
      for (const [top, n] of marks) if (top < line) s = n;
      setStep(s);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    const remeasure = () => {
      measure();
      onScroll();
    };
    measure();
    update();
    const ro = new ResizeObserver(remeasure);
    ro.observe(document.body);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", remeasure);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", remeasure);
    };
  }, [t.status]);

  const head = <SecHead id="case" tags={<><Tag kind="real">对话、调用为实测</Tag><Tag kind="assume">返工、赔偿为假设单价</Tag></>} />;
  if (t.status !== "ready")
    return (
      <section className="sec sec-case" id="case" aria-labelledby="case-t">
        {head}
        <p className="dim">{t.status === "error" ? t.message : "读取这一单的记录…"}</p>
      </section>
    );

  const d = t.data;
  const calls = d.calls_detail;
  const until = step < 0 ? 0 : step >= MOMENTS.length ? Infinity : MOMENTS[step].untilSeq;
  const lit = calls.filter((c) => c.seq <= until);
  const fee = lit.reduce((a, c) => a + c.cost, 0);
  const maxCost = Math.max(...calls.map((c) => c.cost));
  const cancelTurn = d.transcript.find((x) => x.role === "agent" && x.tools.some((y) => y.name === "cancel_reservation"));
  const cancelSeq = cancelTurn && cancelTurn.role === "agent" ? cancelTurn.seq : null;
  const cancelCall = calls.find((c) => c.seq === cancelSeq)!;
  const call: CallDetail = calls.find((c) => c.seq === picked) ?? (step >= MOMENTS.length - 1 ? cancelCall : lit[lit.length - 1]) ?? calls[0];
  const callNo = calls.indexOf(call) + 1;
  // 每一刻在调用条上管到哪一根
  const ends = MOMENTS.map((m) => calls.filter((c) => c.seq <= m.untilSeq).length);
  const lookups = d.transcript.filter((x, i) => i <= MOMENTS[0].lines[1].turn && x.role === "agent" && x.tools.some((y) => y.name === "get_reservation_details")).length;

  const rework = p.rework_cost.value;
  const comp = p.compensation.value;
  const handoff = p.handoff_cost.value;
  const after = (model.breakdown.total - rework - comp + handoff) / model.n;
  const S = 168; // 返工 + 赔偿那一块的边长；模型费按面积缩
  const s = S * Math.sqrt(d.cost / (rework + comp));

  return (
    <section className="sec sec-case" id="case" aria-labelledby="case-t">
      {head}
      <Ticket d={d} />
      <div className="case-grid">
        <ol className="case-moments" ref={list}>
          {MOMENTS.map((mo, i) => (
            <li key={mo.title} data-step={i} className={`case-moment${step === i ? " on" : step > i ? " past" : ""}`}>
              <p className="cm-no num">{String(i + 1).padStart(2, "0")}</p>
              <h3>{mo.title}</h3>
              {i === 0 && <p className="cm-note">两句话之间，Agent 逐个查了客户名下的 {lookups} 个订单。</p>}
              {mo.lines.map((line) => {
                const text = d.transcript[line.turn];
                return (
                  <blockquote key={line.turn} className={`cq ${line.who === "客户" ? "cq-user" : "cq-agent"}`}>
                    <span className="cq-who">{line.who}</span>
                    <p>
                      {line.parts.map((x, j) => (
                        <Fragment key={j}>
                          {j > 0 && <span className="cq-gap">……</span>}
                          {marked(x, line)}
                        </Fragment>
                      ))}
                    </p>
                    {line.action && text.role === "agent" && <span className="cq-act">执行写操作：{line.action}</span>}
                  </blockquote>
                );
              })}
            </li>
          ))}
          <li data-step={MOMENTS.length} className={`case-moment case-result${step >= MOMENTS.length ? " on" : ""}`}>
            <h3>这一单的账</h3>
            <div className="cr">
              <svg className="cr-vis" viewBox={`0 0 ${S + 2} ${S + 2}`} width={S + 2} height={S + 2} role="img" aria-label={`面积对比：模型费 ${cny(d.cost)}，返工和赔偿 ${cny(rework + comp, { digits: 0 })}`}>
                <rect x={1} y={1} width={(S * rework) / (rework + comp)} height={S} className="seg-rework" />
                <rect x={1 + (S * rework) / (rework + comp)} y={1} width={(S * comp) / (rework + comp)} height={S} className="seg-comp" />
                <rect x={1} y={1} width={Math.max(2, s)} height={Math.max(2, s)} className="seg-fee" />
              </svg>
              <table className="cr-bill">
                <tbody>
                  <tr>
                    <th>
                      模型费 <Tag kind="real" />
                    </th>
                    <td>{d.calls} 次调用</td>
                    <td className="num">{cny(d.cost)}</td>
                  </tr>
                  <tr>
                    <th>
                      返工 <Tag kind="assume" />
                    </th>
                    <td>人工把订单改回来</td>
                    <td className="num">{cny(rework, { digits: 0 })}</td>
                  </tr>
                  <tr>
                    <th>
                      赔偿 <Tag kind="assume" />
                    </th>
                    <td>补偿客户</td>
                    <td className="num">{cny(comp, { digits: 0 })}</td>
                  </tr>
                  <tr className="sum">
                    <th>合计</th>
                    <td>模型费占 {((d.cost / (d.cost + rework + comp)) * 100).toFixed(1)}%</td>
                    <td className="num">{cny(d.cost + rework + comp, { digits: 2 })}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="cr-note">面积按金额画。测试数据里，这一单取消后还全额退走了 ¥{CASE_REFUND.toLocaleString("zh-CN")}，本方案没有计入。</p>
            <p className="cr-batch">
              对整批的影响：假如在执行取消之前拦下这一次、改为转人工（{cny(handoff, { digits: 0 })}），{model.name} 整批每成功完成一单从{" "}
              <b className="num">{cny(model.breakdown.per_done, { digits: 2 })}</b> 降到 <b className="num acc-v">{cny(after, { digits: 2 })}</b>。哪些办错能在改单前拦下，见 <a href="#levers">05 决策</a>。
            </p>
            <More onClick={() => open(taskDrawer(CASE_RUN, model.name, CASE_ID, cancelSeq ?? undefined))}>看这一单完整的对话和 {d.calls} 次调用</More>
          </li>
        </ol>

        <aside className="case-panel" aria-label={`第 ${CASE_ID} 单的模型调用`}>
          <p className="cp-kicker">
            {model.name} · 第 {CASE_ID} 单 · 模型调用
          </p>
          <p className="cp-fee">
            <Num value={fee} format={(v) => yuan(v, 3)} duration={0.6} />
            <span>
              账单上已记 {lit.length} / {calls.length} 次
            </span>
          </p>
          <div className="cp-strip" role="group" aria-label="这一单的每一次模型调用，柱高按费用">
            {calls.map((c, i) => (
              <button
                key={c.seq}
                className={`${c.seq <= until ? "lit" : ""}${c.seq === cancelSeq ? " cancel" : ""}${c.seq === call.seq ? " sel" : ""}`}
                style={{ height: `${Math.max(6, (c.cost / maxCost) * 100)}%` }}
                onClick={() => setPicked(c.seq)}
                aria-label={`第 ${i + 1} 次调用，${yuan(c.cost, 4)}${c.seq === cancelSeq ? "，执行取消" : ""}`}
                aria-pressed={c.seq === call.seq}
              />
            ))}
          </div>
          <div className="cp-ticks" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${calls.length}, minmax(0, 1fr))` }}>
            {ends.map((e, i) => (
              <span key={i} className={step >= i ? "on" : undefined} style={{ gridColumn: `${(i ? ends[i - 1] : 0) + 1} / ${e + 1}` }}>
                {String(i + 1).padStart(2, "0")}
              </span>
            ))}
          </div>

          <div className="cp-call">
            <p className="cp-call-h">
              第 {callNo} 次调用{call.seq === cancelSeq && <b className="hot">　执行取消</b>}
              <span className="num">{yuan(call.cost, 4)}</span>
            </p>
            <table>
              <tbody>
                <tr>
                  <th>输入 · 未命中缓存</th>
                  <td className="num">
                    {int(call.miss)} × ¥{model.price.input}/百万
                  </td>
                  <td className="num">{yuan(call.cost_miss, 6)}</td>
                </tr>
                <tr>
                  <th>输入 · 命中缓存</th>
                  <td className="num">
                    {int(call.hit)} × ¥{model.price.cached}/百万
                  </td>
                  <td className="num">{yuan(call.cost_hit, 6)}</td>
                </tr>
                <tr>
                  <th>输出</th>
                  <td className="num">
                    {int(call.out)} × ¥{model.price.output}/百万
                  </td>
                  <td className="num">{yuan(call.cost_out, 6)}</td>
                </tr>
              </tbody>
            </table>
            <p className="cp-trace">
              按公开价目表，折扣系数 {p.discount.value} · 追踪号 <code>{call.trace_id}</code>
            </p>
          </div>

          <p className={`cp-cons${step >= MOMENTS.length ? " on" : ""}`}>
            执行取消的这一次调用 <b className="num">{yuan(cancelCall.cost, 4)}</b>，换来返工 {cny(rework, { digits: 0 })} 和赔偿 {cny(comp, { digits: 0 })}。
          </p>
        </aside>
      </div>
      <Scope id="case" />
    </section>
  );
}
