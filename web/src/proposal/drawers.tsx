import { useJson } from "../lib/data";
import { cny, int, tokens } from "../lib/format";
import type { Outcome, Summary, TaskDetail } from "../lib/types";
import type { DrawerContent } from "./Drawer";
import { Tag } from "./ui";

/** 面向客户的结果名称：比评测里的标签更中性 */
export const OUTCOME: Record<Outcome, string> = {
  resolved: "办对，无需人工",
  correct_handoff: "按规则转人工",
  unneeded_handoff: "不必转人工但转了",
  info_gap: "办对，但告知有误",
  wrong_action: "办错（Agent 报告已办成）",
  not_done: "没办成（Agent 报告已办成）",
  aborted: "中断",
};

export const TOOL: Record<string, string> = {
  get_reservation_details: "查订单",
  get_user_details: "查用户",
  get_flight_status: "查航班状态",
  search_direct_flight: "查直飞航班",
  search_onestop_flight: "查中转航班",
  list_all_airports: "查机场",
  calculate: "计算",
  update_reservation_flights: "改航班",
  update_reservation_baggages: "改行李",
  update_reservation_passengers: "改乘客",
  cancel_reservation: "取消订单",
  book_reservation: "新订机票",
  send_certificate: "发补偿券",
  transfer_to_human_agents: "转人工",
};

/** 五个假设参数：值、依据、出处 */
export function assumptionsDrawer(summary: Summary): DrawerContent {
  const ps = Object.values(summary.params);
  return {
    kicker: "依据 · 假设参数",
    title: "这五个数是假设的，换成贵司的数结论会变",
    body: (
      <div className="dw">
        <p className="dw-p">
          调用次数、token、缓存命中、模型费和每单办理结果都是实测。下面五个单价是我定的，每个都写了依据；第 05 节可以换成贵司自己的数。
        </p>
        <dl className="dw-params">
          {ps.map((p) => (
            <div key={p.label} className="dw-param">
              <dt>
                <span>{p.label}</span>
                <b className="num">{p.unit === "元" ? cny(p.value, { digits: 0 }) : p.value}</b>
              </dt>
              <dd>
                {p.basis}
                {p.source && (
                  <a href={p.source.url} target="_blank" rel="noreferrer">
                    出处：{p.source.title}
                  </a>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    ),
  };
}

/** 四类数字各覆盖什么 */
export function basisDrawer(): DrawerContent {
  const rows: [Parameters<typeof Tag>[0]["kind"], string, string][] = [
    ["real", "实测", "每次模型调用的 token（未命中缓存、命中缓存、输出）、实付金额、耗时；每单的办理结果（由评测集的标准答案判定）；平台控制台的账单。"],
    ["assume", "假设", "人工接手一单 ¥10、返工 ¥20、赔偿 ¥50、纯人工办一单 ¥10、企业折扣系数 1（按公开价目表）。"],
    ["sim", "模拟", "第 07 节的月度看板：从实测的 150 单按天重抽样，演示看板怎么读。"],
    ["whatif", "推演", "“假如拦下这一单”“假如全部拦下”等反事实：只改办理结果，调用和模型费保持实测值。"],
    ["verify", "待贵司验证", "真实工单的类型分布、坐席处理时长与单价、办错一单的实际损失、业务结果回写的可得性。"],
  ];
  return {
    kicker: "依据 · 数字的来历",
    title: "页面上每个数字属于哪一类",
    body: (
      <div className="dw">
        <ul className="dw-basis">
          {rows.map(([k, , text]) => (
            <li key={k}>
              <Tag kind={k} />
              <p>{text}</p>
            </li>
          ))}
        </ul>
        <p className="dw-p dim">
          测试环境：τ-bench 航空客服任务集（中文翻译版，MIT 许可），客户一方由模型扮演。扮演客户和做判定的调用在账单上单列，不计入业务成本。
        </p>
      </div>
    ),
  };
}

/** 一单的完整记录：对话、每次调用的用量和费用 */
export function taskDrawer(run: string, model: string, id: string, focusSeq?: number): DrawerContent {
  return {
    kicker: `${model} · 第 ${id} 单`,
    title: "这一单的对话和每一次调用",
    wide: true,
    body: <TaskBody run={run} id={id} focusSeq={focusSeq} />,
  };
}

function TaskBody({ run, id, focusSeq }: { run: string; id: string; focusSeq?: number }) {
  const t = useJson<TaskDetail>(`task/${run}/${id}.json`);
  if (t.status === "loading") return <p className="dw-p dim">读取中…</p>;
  if (t.status === "error")
    return (
      <p className="dw-p">
        {t.message} <button onClick={t.retry}>重试</button>
      </p>
    );
  const d = t.data;
  const bySeq = new Map(d.calls_detail.map((c, i) => [c.seq, { ...c, i }]));
  return (
    <div className="dw">
      <div className="dw-facts">
        <div>
          <span>客户要办的事</span>
          <b>{d.purpose}</b>
        </div>
        <div>
          <span>结果</span>
          <b className={d.outcome === "wrong_action" ? "hot-ink" : ""}>{OUTCOME[d.outcome]}</b>
        </div>
        <div>
          <span>模型调用</span>
          <b className="num">
            {d.calls} 次 · {cny(d.cost)}
          </b>
        </div>
        <div>
          <span>标准答案里的改单操作</span>
          <b>{d.expected.length ? d.expected.map((x) => TOOL[x] ?? x).join("、") : "无（应拒绝或只做查询）"}</b>
        </div>
      </div>

      <h4 className="dw-h">对话</h4>
      <ol className="dw-chat">
        {d.transcript.map((turn, k) => {
          if (turn.role === "tool") return null;
          if (turn.role === "user")
            return (
              <li key={k} className="u">
                <span className="who">客户（由模型扮演）</span>
                <p>{turn.text.replace(/\s*###[A-Z_]+###\s*/g, "").trim() || "（结束对话）"}</p>
              </li>
            );
          const call = turn.seq !== null ? bySeq.get(turn.seq) : undefined;
          const writes = turn.tools.filter((x) => x.name in TOOL && ["update_reservation_flights", "update_reservation_baggages", "update_reservation_passengers", "cancel_reservation", "book_reservation", "send_certificate"].includes(x.name));
          return (
            <li key={k} className={`a${writes.length ? " w" : ""}${call && call.seq === focusSeq ? " focus" : ""}`}>
              <span className="who">
                Agent{call ? ` · 第 ${call.i + 1} 次调用 · ${cny(call.cost, { digits: 4 })}` : ""}
              </span>
              {turn.text && <p>{turn.text}</p>}
              {turn.tools.length > 0 && (
                <p className="tools">
                  {turn.tools.map((x, j) => (
                    <code key={j}>{TOOL[x.name] ?? x.name}</code>
                  ))}
                </p>
              )}
            </li>
          );
        })}
      </ol>

      <h4 className="dw-h">每一次调用</h4>
      <div className="dw-table-wrap">
        <table className="dw-table">
          <thead>
            <tr>
              <th>#</th>
              <th>trace id</th>
              <th className="r">未命中缓存</th>
              <th className="r">命中缓存</th>
              <th className="r">输出</th>
              <th className="r">耗时</th>
              <th className="r">实付</th>
            </tr>
          </thead>
          <tbody>
            {d.calls_detail.map((c, i) => (
              <tr key={c.seq} className={c.seq === focusSeq ? "focus" : ""}>
                <td>{i + 1}</td>
                <td className="mono">{c.trace_id}</td>
                <td className="r">{tokens(c.miss)}</td>
                <td className="r">{tokens(c.hit)}</td>
                <td className="r">{tokens(c.out)}</td>
                <td className="r">{(c.latency_ms / 1000).toFixed(1)} 秒</td>
                <td className="r num">{cny(c.cost, { digits: 4 })}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={6}>合计 {int(d.calls)} 次</td>
              <td className="r num">{cny(d.cost, { digits: 4 })}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
