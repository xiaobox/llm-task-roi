import { ModelName } from "../charts/parts";
import { cpst } from "../lib/calc";
import { cny, pct } from "../lib/format";
import { COST_PARTS, OUTCOME_COLOR, modelStyle } from "../lib/theme";
import type { Outcome, Params, Row, Summary } from "../lib/types";

const RULES: { outcome: Outcome; how: string; success: boolean; pay: string }[] = [
  { outcome: "resolved", how: "订单的最终状态和标准答案一致，该告知的信息都说了，没有转人工", success: true, pay: "无" },
  { outcome: "correct_handoff", how: "按业务规则这一单 Agent 不该办，它也确实转给了人工", success: true, pay: "人工办理一单（规则内）" },
  { outcome: "info_gap", how: "订单改对了，但该告诉客户的信息没说或说错了，比如费用总额", success: false, pay: "客户回头再问，人工接手一单" },
  { outcome: "unneeded_handoff", how: "这一单本来能办，Agent 却转给了人工", success: false, pay: "人工接手一单" },
  { outcome: "not_done", how: "会话正常结束，订单没有任何改动，也没有转人工", success: false, pay: "客户回头再来，人工接手一单" },
  { outcome: "wrong_action", how: "会话正常结束，订单被改成了错误的状态", success: false, pay: "返工，加赔偿" },
  { outcome: "aborted", how: "超出步数上限、连续报错等异常结束", success: false, pay: "人工接手一单" },
];

/** “为什么分母不是 Agent 成功数”的算例：数字由同一套计算函数算出，不手填 */
function mismatchExample(p: Params) {
  const a: Row[] = [...Array(5).fill(["resolved", 0]), ...Array(5).fill(["unneeded_handoff", 0])];
  const b: Row[] = [...Array(9).fill(["resolved", 4.5]), ...Array(1).fill(["unneeded_handoff", 4.5])];
  const ca = cpst(a, p);
  const cb = cpst(b, p);
  return { ca, cb, wrongA: ca.total / ca.n_success, wrongB: cb.total / cb.n_success };
}

export function Method({ summary, params }: { summary: Summary; params: Params }) {
  const silent = new Set(summary.silent_failures);
  const callsPerTask = summary.models.reduce((a, m) => a + m.calls, 0) / summary.models.reduce((a, m) => a + m.n, 0);
  const ex = mismatchExample(params);
  return (
    <section className="chapter" id="method">
      <h2>口径：分子里算了谁的钱，分母里就得算谁办成的单</h2>
      <div className="prose">
        <p>
          一个任务是客户的一次来访：他想退一张票、改一个航班、加一件行李。完成它要调用模型很多次，这次实测平均每个任务 {callsPerTask.toFixed(0)} 次。所以成本要先从“每次调用”归到“每个任务”，再按任务的结果来算。
        </p>
      </div>

      <div className="formula" role="math" aria-label="办成一单的全成本，等于全部任务的模型费乘折扣，加人工接手、返工和赔偿，除以最终办成的任务数">
        <span className="lhs">办成一单的全成本</span>
        <span className="op">=</span>
        <span className="frac">
          <span className="top">
            <span className="term">
              <i style={{ background: COST_PARTS[0].color }} />
              全部任务的模型费 × 折扣
            </span>
            <span className="op">+</span>
            <span className="term">
              <i style={{ background: COST_PARTS[1].color }} />
              <i style={{ background: COST_PARTS[2].color, marginLeft: -4 }} />
              人工接手
            </span>
            <span className="op">+</span>
            <span className="term">
              <i style={{ background: COST_PARTS[3].color }} />
              返工
            </span>
            <span className="op">+</span>
            <span className="term">
              <i style={{ background: COST_PARTS[4].color }} />
              赔偿
            </span>
          </span>
          <span className="bot">最终办成的任务数</span>
        </span>
      </div>

      <div className="prose block">
        <ul>
          <li>
            <strong>模型费按实付算，失败的也算。</strong>一次调用的输入分两段：缓存没命中的按输入价，命中的按缓存价，再加上输出。失败任务的调用、报错之后重来的调用，照样花了钱，都留在分子里。
          </li>
          <li>
            <strong>成功由业务事实判定，不听模型自己说。</strong>这次实测的判据是订单数据库的最终状态与标准答案一致，并且该告知客户的信息已经告知。Agent 说“已为您办理成功”不算数。
          </li>
          <li>
            <strong>失败之后的钱，按失败的类型计。</strong>七种结果、各自之后还要付什么，见下表。
          </li>
          <li>
            <strong>分母是最终办成的单，不管最后是谁办成的。</strong>Agent 没办成的单，人工接手后也办成了，接手的钱在分子里，这一单就该在分母里。这次实测假设没办成的单最终都由人工办成，所以分母等于任务总数。
          </li>
        </ul>

        <h3>为什么分母不用 Agent 的成功数</h3>
        <p>
          “总花费 ÷ 成功任务数”是最常见的写法，在失败任务直接丢弃的场景里（比如批量生成，不合格的就不要了）它是对的，上面的公式在那种场景里也会退化成它。但客服这类有人工兜底的场景，这样除会出错：人工把失败的单办完的钱进了分子，这些单却没进分母。
        </p>
        <p>
          举个例子，每 10 单：方案甲模型免费，成功率 {pct(ex.ca.n_success / ex.ca.n)}，其余转人工，总共花 {cny(ex.ca.total, { digits: 0 })}；方案乙每单模型费 ¥4.5，成功率 {pct(ex.cb.n_success / ex.cb.n)}，总共花 {cny(ex.cb.total, { digits: 0 })}。两种方案下 10 单最后都办成了，甲明明更省。可是除以 Agent 成功数，甲是 {cny(ex.wrongA)}、乙是 {cny(ex.wrongB)}，排序反了。按最终办成数除，甲 {cny(ex.ca.per_done)}、乙 {cny(ex.cb.per_done)}，和总账一致。
        </p>
        <p>所以这里配对给出两个数：只看模型本身的效率，用“模型费 ÷ Agent 成功数”；回答客户问的“办成一单到底花多少钱”、以及和纯人工比，用“全部花费 ÷ 最终办成数”。</p>
      </div>

      <figure className="fig">
        <figcaption>
          <div className="fig-title">七种结果，各自算不算成功、之后还要付什么</div>
          <div className="fig-sub">右边几列是这次实测里各模型落在每一类的任务数。</div>
        </figcaption>
        <div className="table-scroll">
          <table className="data" style={{ minWidth: 860 }}>
            <thead>
              <tr>
                <th>结果</th>
                <th>怎么判定</th>
                <th>Agent 做对了吗</th>
                <th>之后还要付的钱</th>
                {summary.models.map((m) => (
                  <th key={m.run} className="r">
                    <ModelName name={m.name} color={modelStyle(m.run).color} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {RULES.map((r) => (
                <tr key={r.outcome}>
                  <td>
                    <span className="badge">
                      <i style={{ background: OUTCOME_COLOR[r.outcome] }} />
                      {summary.outcome_labels[r.outcome]}
                    </span>
                    {silent.has(r.outcome) && <small>隐性失败</small>}
                  </td>
                  <td style={{ minWidth: 260, whiteSpace: "normal" }}>{r.how}</td>
                  <td>{r.success ? "是" : "否"}</td>
                  <td>{r.pay}</td>
                  {summary.models.map((m) => (
                    <td key={m.run} className="r">
                      {m.outcomes[r.outcome] || <span className="faint">0</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={4}>任务数</td>
                {summary.models.map((m) => (
                  <td key={m.run} className="r">
                    {m.n}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      </figure>

      <div className="prose block">
        <h3>隐性失败是账单上看不到的那部分</h3>
        <p>
          标了“隐性失败”的三类有一个共同点：会话正常结束，系统当时记的是“已办结”。客户过几天发现退款没到、航班没改，才会回来。这类失败不产生任何额外的模型费，账单上没有它的痕迹，花的全是之后的人工和赔偿。只看账单的算法漏掉的主要就是它。
        </p>
        <h3>投入产出比怎么算</h3>
        <p>
          有了办成一单的全成本，投入产出比只差一个参照物：同样的任务全由人工办，每单多少钱。（人工成本 − 全成本）÷ 全成本，就是每在这套方案上花 1 元，比纯人工省下几元。这个数为负，说明现在这样用还不如人工。
        </p>
      </div>
    </section>
  );
}
