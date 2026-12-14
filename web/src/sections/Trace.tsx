import { useMemo, useRef, useState } from "react";
import { useJson } from "../lib/data";
import { cny, tokens } from "../lib/format";
import { OUTCOME_COLOR, OUTCOME_ORDER, modelStyle } from "../lib/theme";
import type { Outcome, Summary, TaskDetail, TaskSummary, Turn } from "../lib/types";

const WRITE_TOOLS = new Set(["book_reservation", "cancel_reservation", "update_reservation_flights", "update_reservation_baggages", "update_reservation_passengers", "send_certificate"]);

function humanAfter(outcome: Outcome, s: Summary): string {
  const p = s.params;
  if (outcome === "resolved") return "之后不用再花钱";
  if (outcome === "wrong_action") return `之后要返工（${cny(p.rework_cost.value, { digits: 0 })}）并赔偿（${cny(p.compensation.value, { digits: 0 })}）`;
  if (outcome === "correct_handoff") return `人工办理一单（${cny(p.handoff_cost.value, { digits: 0 })}），结果无误，不算失败`;
  return `之后要人工接手一单（${cny(p.handoff_cost.value, { digits: 0 })}）`;
}

function ToolTurn({ turn }: { turn: Extract<Turn, { role: "tool" }> }) {
  const [open, setOpen] = useState(false);
  const long = turn.text.length > 220;
  return (
    <div className={`turn tool${open ? " open" : ""}${turn.error ? " err" : ""}`}>
      <span className="who">{turn.error ? "报错" : "返回"}</span>
      <div style={{ minWidth: 0 }}>
        <div className="say">{open || !long ? turn.text : `${turn.text.slice(0, 220)}…`}{open && turn.truncated ? " …（已截断，完整内容在仓库的原始记录里）" : ""}</div>
        {long && (
          <button className="more" onClick={() => setOpen((v) => !v)}>
            {open ? "收起" : "展开"}
          </button>
        )}
      </div>
    </div>
  );
}

function Detail({ run, id, summary }: { run: string; id: string; summary: Summary }) {
  const state = useJson<TaskDetail>(`task/${run}/${id}.json`);
  const [hl, setHl] = useState<number | null>(null);
  if (state.status === "loading")
    return (
      <div className="task-detail">
        <div className="skeleton" style={{ width: "50%" }} />
        <div className="skeleton" style={{ width: "80%" }} />
      </div>
    );
  if (state.status === "error")
    return (
      <div className="task-detail">
        这一单的明细没有读出来：{state.message}。
        <button className="btn" onClick={state.retry} style={{ marginLeft: 12 }}>
          重新读取
        </button>
      </div>
    );
  const t = state.data;
  const checks = (t.communicate_checks as { info?: string; met?: boolean }[]).filter((c) => c && typeof c === "object");
  return (
    <div className="task-detail">
      <p className="verdict">
        <b style={{ fontWeight: 600 }}>判定：{summary.outcome_labels[t.outcome]}。</b>
        订单最终状态与标准答案{t.db_match === null ? "未比对" : t.db_match ? "一致" : "不一致"}
        {checks.length > 0 && <>；该告知的信息 {checks.filter((c) => c.met).length}/{checks.length} 项说对了{checks.some((c) => !c.met) && <>（应说到而没说对的：{checks.filter((c) => !c.met).map((c) => c.info).join("、")}）</>}</>}
        ；{t.transferred ? "转了人工" : "没有转人工"}；改动订单的操作 {t.writes.length} 次{t.writes.length > 0 && <>（<span className="mono">{t.writes.join("、")}</span>）</>}
        {t.expected.length > 0 && <>，标准答案里应有 {t.expected.length} 次</>}。模型费 {cny(t.cost)}，{humanAfter(t.outcome, summary)}。
      </p>
      <div className="cols">
        <div className="panel">
          <h4>
            这一单的 {t.calls_detail.length} 次模型调用，合计 {cny(t.cost)}
          </h4>
          <div className="table-scroll" style={{ margin: 0, padding: 0 }}>
            <table className="data">
              <thead>
                <tr>
                  <th>请求编号</th>
                  <th className="r">未命中</th>
                  <th className="r">命中缓存</th>
                  <th className="r">输出</th>
                  <th className="r wide-only">耗时</th>
                  <th className="r">费用（元）</th>
                </tr>
              </thead>
              <tbody>
                {t.calls_detail.map((c) => (
                  <tr key={c.seq} className={hl === c.seq ? "hl" : undefined} onMouseEnter={() => setHl(c.seq)} onMouseLeave={() => setHl(null)}>
                    <td className="mono" title={c.response_id ? `平台返回的响应 ID：${c.response_id}` : undefined}>
                      {c.trace_id.split("-").pop()}
                      {c.after_tool_error && <small>报错后重来</small>}
                    </td>
                    <td className="r">{tokens(c.miss)}</td>
                    <td className="r">{tokens(c.hit)}</td>
                    <td className="r">{tokens(c.out)}</td>
                    <td className="r wide-only">{(c.latency_ms / 1000).toFixed(1)}s</td>
                    <td className="r">{c.cost.toFixed(5)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>合计</td>
                  <td className="r">{tokens(t.tokens.miss)}</td>
                  <td className="r">{tokens(t.tokens.hit)}</td>
                  <td className="r">{tokens(t.tokens.out)}</td>
                  <td className="r wide-only">{t.duration_s}s</td>
                  <td className="r">{t.cost.toFixed(5)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="faint" style={{ fontSize: 12, lineHeight: 1.6, marginTop: 8 }}>
            请求编号是转发时写进请求头 X-Trace-Id 的值（完整形式 <span className="mono">{t.calls_detail[0]?.trace_id}</span>），平台在响应头里原样带回，可以拿它去平台侧查同一次请求。扮演客户的模型另花 {cny(t.sim_cost)}，不计入本单。
          </p>
        </div>
        <div className="panel">
          <h4>对话记录</h4>
          <div className="transcript" tabIndex={0} aria-label="对话记录，可滚动">
            {t.transcript.map((turn, i) => {
              if (turn.role === "tool") return <ToolTurn key={i} turn={turn} />;
              if (turn.role === "user")
                return (
                  <div key={i} className="turn user">
                    <span className="who">客户</span>
                    <div className="say">{turn.text}</div>
                  </div>
                );
              return (
                <div key={i} className="turn agent" style={hl !== null && hl === turn.seq ? { background: "#fdf1ee" } : undefined} onMouseEnter={() => setHl(turn.seq)} onMouseLeave={() => setHl(null)}>
                  <span className="who">Agent</span>
                  <div className="say">
                    {turn.text}
                    {turn.seq !== null && <span className="seq">#{String(turn.seq).padStart(5, "0")}</span>}
                    {turn.tools.map((tool, j) => (
                      <span key={j} className={`toolcall${tool.handoff ? " handoff" : WRITE_TOOLS.has(tool.name) ? " write" : ""}`}>
                        {tool.handoff ? "转人工 " : WRITE_TOOLS.has(tool.name) ? "改订单 " : "查询 "}
                        {tool.name}({JSON.stringify(tool.args)})
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/** 地址里的 #t=批次:任务编号，指向某一单。把链接发给别人，打开就是这一单的明细。 */
function readLink(runs: string[]): { run: string; id: string } | null {
  const m = /^#t=([\w-]+):(\w+)$/.exec(window.location.hash);
  return m && runs.includes(m[1]) ? { run: m[1], id: m[2] } : null;
}

export function Trace({ summary }: { summary: Summary }) {
  const linked = useMemo(() => readLink(summary.models.map((m) => m.run)), [summary]);
  const [run, setRun] = useState(linked?.run ?? summary.models[0].run);
  const [filter, setFilter] = useState<Outcome | "all" | "failed">(linked ? "all" : "failed");
  const [open, setOpen] = useState<string | null>(linked?.id ?? null);
  const scrolled = useRef(false);

  const toggle = (id: string | null) => {
    setOpen(id);
    window.history.replaceState(null, "", id ? `#t=${run}:${id}` : "#trace");
  };
  const list = useJson<TaskSummary[]>(`tasks/${run}.json`);
  const success = useMemo(() => new Set(summary.success_outcomes), [summary]);
  const model = summary.models.find((m) => m.run === run)!;

  const rows = list.status === "ready" ? list.data : [];
  const shown = rows.filter((t) => (filter === "all" ? true : filter === "failed" ? !success.has(t.outcome) : t.outcome === filter));
  const sum = shown.reduce((a, t) => a + t.cost, 0);
  const failedCount = rows.filter((t) => !success.has(t.outcome)).length;

  return (
    <section className="chapter" id="trace">
      <h2>逐条追溯：每个数都能点到那一单、那一次调用</h2>
      <div className="prose">
        <p>
          上面所有金额都是从下面这张表加出来的。每个任务一行，点开能看到它的每一次模型调用（用量、缓存命中、耗时、费用）和完整的对话记录，以及它为什么被判成这个结果。客户对哪个数有疑问，就从汇总数一路点到具体那一单。点开之后地址栏就是这一单的链接，可以直接发给同事。
        </p>
      </div>

      <div className="explorer">
        <div className="explorer-bar">
          <div className="tabs-scroll">
            <div className="tabs" role="group" aria-label="选择模型">
              {summary.models.map((m) => (
                <button
                  key={m.run}
                  aria-pressed={m.run === run}
                  onClick={() => {
                    setRun(m.run);
                    setOpen(null);
                  }}
                >
                  <i style={{ background: modelStyle(m.run).color }} />
                  {m.name}
                </button>
              ))}
            </div>
          </div>
          <div className="chips" role="group" aria-label="按结果筛选">
            <button className="chip" aria-pressed={filter === "failed"} onClick={() => setFilter("failed")}>
              只看失败 <span className="n">{failedCount}</span>
            </button>
            <button className="chip" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
              全部 <span className="n">{rows.length}</span>
            </button>
            {OUTCOME_ORDER.filter((o) => model.outcomes[o] > 0).map((o) => (
              <button key={o} className="chip" aria-pressed={filter === o} onClick={() => setFilter(o)}>
                <i style={{ background: OUTCOME_COLOR[o] }} />
                {summary.outcome_labels[o]} <span className="n">{model.outcomes[o]}</span>
              </button>
            ))}
          </div>
        </div>

        {list.status === "loading" && (
          <div className="state">
            正在读取任务列表。
            <div className="skeleton" />
            <div className="skeleton" />
            <div className="skeleton" />
          </div>
        )}
        {list.status === "error" && (
          <div className="state">
            任务列表没有读出来：{list.message}。
            <button className="btn" onClick={list.retry}>
              重新读取
            </button>
          </div>
        )}
        {list.status === "ready" && (
          <>
            <div className="task-head" aria-hidden="true">
              <span>编号</span>
              <span>任务（考察点）</span>
              <span>结果</span>
              <span className="r">调用</span>
              <span className="r">输入</span>
              <span className="r">模型费</span>
              <span />
            </div>
            <div className="task-list">
              {shown.length === 0 && (
                <div className="state">
                  {model.name} 没有这一类任务。
                  <button className="btn" onClick={() => setFilter("all")}>
                    看全部
                  </button>
                </div>
              )}
              {shown.map((t) => {
                const isOpen = open === t.id;
                return (
                  <div key={t.id}>
                    <button
                      className="task-row"
                      aria-expanded={isOpen}
                      onClick={() => toggle(isOpen ? null : t.id)}
                      ref={
                        linked && linked.id === t.id && linked.run === run
                          ? (el) => {
                              if (el && !scrolled.current) {
                                scrolled.current = true;
                                el.scrollIntoView({ block: "start", behavior: "instant" });
                              }
                            }
                          : undefined
                      }
                    >
                      <span className="id">{t.id}</span>
                      <span className="purpose" title={t.purpose}>
                        {t.purpose}
                      </span>
                      <span className="m">
                        <span className="badge">
                          <i style={{ background: OUTCOME_COLOR[t.outcome] }} />
                          {summary.outcome_labels[t.outcome]}
                        </span>
                      </span>
                      <span className="m r">{t.calls}</span>
                      <span className="m r">{tokens(t.tokens.miss + t.tokens.hit)}</span>
                      <span className="m r">{cny(t.cost)}</span>
                      <span className="meta-mobile">
                        <span className="badge">
                          <i style={{ background: OUTCOME_COLOR[t.outcome] }} />
                          {summary.outcome_labels[t.outcome]}
                        </span>
                        <span>{t.calls} 次调用</span>
                        <span>{cny(t.cost)}</span>
                      </span>
                      <svg className="chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                        <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    {isOpen && <Detail run={run} id={t.id} summary={summary} />}
                  </div>
                );
              })}
            </div>
            <p className="faint num" style={{ fontSize: 13, marginTop: 12 }}>
              当前显示 {shown.length} 个任务，模型费合计 {cny(sum, { digits: 4 })}。{model.name} 全部 {rows.length} 个任务合计 {cny(model.model_cost.paid, { digits: 4 })}，和“实测”一章表里的实付合计是同一个数。
            </p>
          </>
        )}
      </div>
    </section>
  );
}
