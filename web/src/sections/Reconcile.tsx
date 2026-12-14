import { Figure } from "../charts/parts";
import type { Loadable } from "../lib/data";
import { cny, int } from "../lib/format";
import type { Reconcile, Summary } from "../lib/types";

const CATEGORY: Record<string, { label: string; note: string }> = {
  agent: { label: "业务 Agent", note: "计入办成一单的成本" },
  user: { label: "扮演客户的模型", note: "实验开销，真实业务里没有" },
  judge: { label: "裁判模型", note: "实验开销，线上对应抽检成本" },
  debug: { label: "调试与连通性测试", note: "正式采集之前的试跑" },
};

const kt = (x: number | null) => (x === null ? "—" : x.toLocaleString("zh-CN", { minimumFractionDigits: 3, maximumFractionDigits: 3 }));
const yuan = (x: number | null) => (x === null ? "—" : x.toFixed(4));

export function ReconcileSection({ recon, summary }: { recon: Loadable<Reconcile>; summary: Summary }) {
  if (recon.status === "loading")
    return (
      <section className="chapter" id="reconcile">
        <h2>对账</h2>
        <div className="state">
          正在读取对账数据。
          <div className="skeleton" />
        </div>
      </section>
    );
  if (recon.status === "error")
    return (
      <section className="chapter" id="reconcile">
        <h2>对账</h2>
        <div className="state">
          对账数据没有读出来：{recon.message}。
          <button className="btn" onClick={recon.retry}>
            重新读取
          </button>
        </div>
      </section>
    );

  const r = recon.data;
  const hasBill = r.rows.some((x) => x.bill_cny !== null);
  const diff = r.totals.ledger_cny - r.totals.bill_cny;
  const diffK = r.totals.ledger_ktokens - r.totals.bill_ktokens;
  const matched = hasBill && Math.abs(diff) < 0.01;
  const unattributed = r.rows.filter((x) => x.bill_cny !== null && x.ledger_calls === 0);
  const cats = Object.entries(r.by_category).sort((a, b) => b[1].cny - a[1].cny);
  const agentCny = r.by_category.agent?.cny ?? 0;
  const taskPaid = summary.models.reduce((a, m) => a + m.model_cost.paid, 0);
  const unlinked = r.orphans.unlinked ?? 0;
  const billed = r.rows.reduce((a, x) => a + x.ledger_calls, 0);

  return (
    <section className="chapter" id="reconcile">
      <h2>
        {hasBill
          ? matched
            ? `对账：自己记的账和平台账单，${int(billed)} 次计费调用只差 ${cny(Math.abs(diff), { digits: 4 })}`
            : `对账：自己记的账和平台账单差 ${cny(Math.abs(diff), { digits: 2 })}，差在哪里列在下面`
          : "对账：自己记的账要能和平台账单对上"}
      </h2>
      <div className="prose">
        <p>
          要让客户信这套算法，第一步是证明分子没算错。办法是两头对：一头是转发时逐次记下的账本，按公开价目表自己算出每次调用的钱；另一头是平台的费用明细。两边按“天 × 模型”汇总后逐行比较。对得上，说明账本没有漏记，计价规则也理解对了（特别是缓存命中的部分怎么计费）。
        </p>
        {!hasBill && <p>平台账单还没有抄录进来，下表右侧暂时是空的。</p>}
      </div>

      <Figure
        tag="real"
        title="账本对平台账单，按模型逐行比较"
        sub={`用量单位是千 token，金额单位是元。${r.bill.source ? `账单来源：${r.bill.source}${r.bill.captured_at ? `，${r.bill.captured_at} 抄录` : ""}。` : ""}`}
        note={
          <>
            {r.bill.granularity && <>平台账单的粒度是{r.bill.granularity}，没有逐次调用的明细，所以对账只能做到这一层；再往下的归因靠自己的账本。</>}
            {r.bill.note && <> {r.bill.note}</>}
            {unattributed.length > 0 && <> 有 {unattributed.length} 行账单在账本里找不到对应的调用，标为“未归因”。</>}
          </>
        }
      >
        <div className="table-scroll">
          <table className="data" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th>模型</th>
                <th className="r">计费调用</th>
                <th className="r">账本用量</th>
                <th className="r">账单用量</th>
                <th className="r">账本金额</th>
                <th className="r">账单金额</th>
                <th className="r">差额</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((x) => (
                <tr key={`${x.day}-${x.model}`}>
                  <td>
                    <span className="mono">{x.model}</span>
                    {x.ledger_calls === 0 && <small>未归因：账本里没有这个模型的调用</small>}
                  </td>
                  <td className="r">{int(x.ledger_calls)}</td>
                  <td className="r">{kt(x.ledger_ktokens)}</td>
                  <td className="r">{kt(x.bill_ktokens)}</td>
                  <td className="r">{yuan(x.ledger_cny)}</td>
                  <td className="r">{yuan(x.bill_cny)}</td>
                  <td className="r" style={{ color: x.bill_cny !== null && Math.abs(x.diff_cny) >= 0.01 ? "var(--bad)" : undefined }}>
                    {x.bill_cny === null ? "—" : `${x.diff_cny >= 0 ? "+" : "−"}${Math.abs(x.diff_cny).toFixed(4)}`}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>合计</td>
                <td className="r">{int(billed)}</td>
                <td className="r">{kt(r.totals.ledger_ktokens)}</td>
                <td className="r">{hasBill ? kt(r.totals.bill_ktokens) : "—"}</td>
                <td className="r">{yuan(r.totals.ledger_cny)}</td>
                <td className="r">{hasBill ? yuan(r.totals.bill_cny) : "—"}</td>
                <td className="r">{hasBill ? `${diff >= 0 ? "+" : "−"}${Math.abs(diff).toFixed(4)}` : "—"}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Figure>

      {hasBill && (
        <div className="prose block">
          <p>
            {matched
              ? `合计差 ${Math.abs(diffK).toFixed(3)} 千 token、${cny(Math.abs(diff), { digits: 4 })}。`
              : `合计差 ${Math.abs(diffK).toFixed(3)} 千 token、${cny(Math.abs(diff), { digits: 4 })}，逐行的差额见上表。`}
            {r.bill.balance_before !== undefined && r.bill.balance_after !== undefined && (
              <> 账户余额从 {cny(r.bill.balance_before, { digits: 4 })} 变成 {cny(r.bill.balance_after, { digits: 4 })}，减少 {cny(r.bill.balance_before - r.bill.balance_after, { digits: 4 })}，是第三个可以互相印证的数。</>
            )}
          </p>
        </div>
      )}

      <Figure tag="real" title="账单上的钱，按用途分开" sub="同一张账单里混着业务调用和非业务调用。算办成一单的成本之前，要先把不属于业务的钱分出去。">
        <div className="table-scroll">
          <table className="data" style={{ minWidth: 620 }}>
            <thead>
              <tr>
                <th>用途</th>
                <th className="r">调用次数</th>
                <th className="r">其中失败</th>
                <th className="r">用量（千 token）</th>
                <th className="r">金额（元）</th>
                <th>怎么处理</th>
              </tr>
            </thead>
            <tbody>
              {cats.map(([k, v]) => (
                <tr key={k}>
                  <td>{CATEGORY[k]?.label ?? k}</td>
                  <td className="r">{int(v.calls)}</td>
                  <td className="r">{v.failed_calls}</td>
                  <td className="r">{kt(v.ktokens)}</td>
                  <td className="r">{yuan(v.cny)}</td>
                  <td>{CATEGORY[k]?.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="fig-note">
          业务 Agent 一行的 {cny(agentCny, { digits: 4 })}，
          {Math.abs(agentCny - taskPaid) < 0.005
            ? `等于三个模型全部任务的模型费之和（${cny(taskPaid, { digits: 4 })}），每一分钱都归到了具体的任务上。`
            : `其中 ${cny(taskPaid, { digits: 4 })} 归到了具体的任务上；另有 ${unlinked} 次调用、${cny(agentCny - taskPaid, { digits: 4 })} 没有对应的任务记录（任务级重跑时被丢弃的那一遍），这部分钱照样花了，这里单独列出，没有藏进任何一单。`}
          {r.failed_calls > 0 &&
            ` 全部调用里有 ${r.failed_calls} 次没有成功（平台返回 5xx，或转发等到超时），账本按 0 元记。${
              hasBill ? (matched ? "上表逐行对平，说明这些请求平台没有计费。" : "平台有没有计费，要看上表的差额。") : "平台有没有计费，等账单抄录进来再核对。"
            }`}
        </div>
      </Figure>

      <div className="prose block">
        <h3>对不上的时候怎么办</h3>
        <p>对账的价值在对不上的那几天。常见的原因有四种，排查顺序也是这个顺序：</p>
        <ol>
          <li>有调用没走转发（别的团队直接拿密钥调了）。账单比账本多，按密钥分开看就能定位。</li>
          <li>计价规则变了：调价、缓存价调整、赠送额度抵扣。用量对得上、金额对不上。</li>
          <li>时区和跨天。账单按平台的自然日切，账本按请求完成时间记。</li>
          <li>流式响应中断。客户端没收到最后一段的用量字段，平台侧照样计费。</li>
        </ol>
        <p>差额不能抹平，要作为“未归因”单独一行留在报表上，直到查清为止。</p>
      </div>
    </section>
  );
}
