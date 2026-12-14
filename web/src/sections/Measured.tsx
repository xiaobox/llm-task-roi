import { OutcomeBars, RateInterval } from "../charts/bars";
import { Figure, ModelName } from "../charts/parts";
import { cny, pct, times, tokens } from "../lib/format";
import { modelStyle } from "../lib/theme";
import type { Reconcile, Summary } from "../lib/types";

export function Measured({ summary, recon }: { summary: Summary; recon: Reconcile | null }) {
  const ms = summary.models;
  const exp = summary.experiment;
  const hitLo = Math.min(...ms.map((m) => m.cache_hit_rate));
  const hitHi = Math.max(...ms.map((m) => m.cache_hit_rate));
  const gapLo = Math.min(...ms.map((m) => m.model_cost.list / m.model_cost.paid));
  const gapHi = Math.max(...ms.map((m) => m.model_cost.list / m.model_cost.paid));
  const silent = ms.reduce((a, m) => a + summary.silent_failures.reduce((b, o) => b + m.outcomes[o], 0), 0);
  const failed = ms.reduce((a, m) => a + m.n - m.n_success, 0);
  const retry = ms.reduce((a, m) => a + m.model_cost.retry, 0);
  const paid = ms.reduce((a, m) => a + m.model_cost.paid, 0);
  const simCost = ms.reduce((a, m) => a + m.sim_cost, 0);

  return (
    <section className="chapter" id="measured">
      <h2>实测：三个价位的模型，同一批 {ms[0].n} 个航空客服任务</h2>
      <div className="prose">
        <p>
          场景是航空公司的订单售后：退票、改签、加行李、改乘客信息、延误补偿。Agent 手里有十几个工具，能查订单、查航班，也能真的改订单。任务取自开源评测集{" "}
          <a href={exp.benchmark.repo}>{exp.benchmark.name}</a> 的航空部分，用它的中文版本。每个任务有一个由模型扮演的客户，带着固定的诉求和性格来对话；对话结束后，评测程序把订单数据库的最终状态和标准答案逐项比对。
        </p>
        <p>
          选这个场景有三个原因。它是多轮、带工具调用的任务，成本结构比一问一答复杂得多；它的成功有客观判据，不依赖人打分；它有“办错了”这种后果比“没办成”更贵的失败，正好是账单看不见的部分。
        </p>
        <p>
          三个模型在硅基流动上各跑一遍，全部请求经过一个本地的记账转发，逐次记下用量、缓存命中和耗时。扮演客户和做裁判的模型固定用 <span className="mono">{exp.simulator_model}</span>，在账单上是单独的一行，一共 {cny(simCost)}，不计入业务成本：真实业务里客户是人，不花模型的钱。
        </p>
      </div>

      <Figure tag="real" title={`成功率从 ${pct(Math.min(...ms.map((m) => m.success_rate)))} 到 ${pct(Math.max(...ms.map((m) => m.success_rate)))}，每个任务的模型费从 ${cny(Math.min(...ms.map((m) => m.ladder.paid_per_task)))} 到 ${cny(Math.max(...ms.map((m) => m.ladder.paid_per_task)))}`} sub="成功率一栏的横线是 95% 置信区间（Wilson）。金额为实付，单位元。">
        <div className="table-scroll">
          <table className="data" style={{ minWidth: 900 }}>
            <thead>
              <tr>
                <th>模型</th>
                <th className="r">输入 / 输出 / 缓存价</th>
                <th>成功率</th>
                <th className="r">每任务调用</th>
                <th className="r">每任务输入</th>
                <th className="r">缓存命中</th>
                <th className="r">每任务实付</th>
                <th className="r">单次耗时中位</th>
              </tr>
            </thead>
            <tbody>
              {ms.map((m) => (
                <tr key={m.run}>
                  <td>
                    <ModelName name={m.name} tier={m.tier} color={modelStyle(m.run).color} />
                  </td>
                  <td className="r">
                    {m.price.input} / {m.price.output} / {m.price.cached ?? "—"}
                    <small>元 / 百万 token</small>
                  </td>
                  <td>
                    <span className="nowrap">
                      <b style={{ fontWeight: 600, display: "inline-block", minWidth: 40 }}>{pct(m.success_rate)}</b>
                      <RateInterval rate={m.success_rate} ci={m.success_ci} color={modelStyle(m.run).color} />
                    </span>
                    <small>
                      {m.n_success}/{m.n}，区间 {pct(m.success_ci[0])}–{pct(m.success_ci[1])}
                    </small>
                  </td>
                  <td className="r">{m.calls_per_task.toFixed(1)} 次</td>
                  <td className="r">{tokens((m.tokens.miss + m.tokens.hit) / m.n)}</td>
                  <td className="r">{pct(m.cache_hit_rate, 1)}</td>
                  <td className="r">
                    {cny(m.ladder.paid_per_task)}
                    <small>最贵的一单 {cny(m.task_cost_max)}</small>
                  </td>
                  <td className="r">{(m.latency_p50_ms / 1000).toFixed(1)} 秒</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Figure>

      <Figure
        tag="real"
        title={`${failed} 个失败任务里，${silent} 个是会话正常结束、当时看不出来的`}
        sub="每个模型的任务按结果分类。灰色是成功，红色是失败，越深代价越大。"
      >
        <OutcomeBars models={ms} labels={summary.outcome_labels} />
      </Figure>

      <div className="prose block">
        <h3>缓存让实付只有标价估算的几分之一</h3>
        <p>
          这类任务每一轮都要把系统提示、工具定义和之前的对话重新发一遍，所以输入里绝大部分是重复的前缀。实测缓存命中率在 {pct(hitLo)} 到 {pct(hitHi)} 之间，命中的部分按缓存价计费。照价目表的输入单价去估，会比实付高出 {times(gapLo)}到 {times(gapHi)}。
        </p>
        <p>
          这件事对客户有两层意思。做预算时别用“token 数 × 标价”，要用实付。更要紧的是，缓存命中率是一个会坏的东西：有人在系统提示开头加了个时间戳，或者调整了工具定义的顺序，前缀就对不上了，模型费当天翻几倍，而业务指标毫无变化。所以它得进监控，见“上线以后”。
        </p>
      </div>

      <Figure tag="real" title="模型费的三段：没命中缓存的输入、命中缓存的输入、输出" sub="单位元，三个模型各自的总额。右边两列是其中花在失败任务上的钱，和工具报错后重来的那些调用的钱。">
        <div className="table-scroll">
          <table className="data" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th>模型</th>
                <th className="r">输入（未命中）</th>
                <th className="r">输入（命中缓存）</th>
                <th className="r">输出</th>
                <th className="r">实付合计</th>
                <th className="r">照标价估</th>
                <th className="r">其中：失败任务</th>
                <th className="r">其中：报错后重来</th>
              </tr>
            </thead>
            <tbody>
              {ms.map((m) => (
                <tr key={m.run}>
                  <td>
                    <ModelName name={m.name} color={modelStyle(m.run).color} />
                  </td>
                  <td className="r">{cny(m.model_cost.miss, { digits: 2 })}</td>
                  <td className="r">{cny(m.model_cost.hit, { digits: 2 })}</td>
                  <td className="r">{cny(m.model_cost.output, { digits: 2 })}</td>
                  <td className="r" style={{ fontWeight: 600 }}>
                    {cny(m.model_cost.paid, { digits: 2 })}
                  </td>
                  <td className="r">{cny(m.model_cost.list, { digits: 2 })}</td>
                  <td className="r">
                    {cny(m.model_cost.on_failure, { digits: 2 })}
                    <small>{pct(m.model_cost.on_failure / m.model_cost.paid)}</small>
                  </td>
                  <td className="r">{cny(m.model_cost.retry, { digits: 2 })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="fig-note">
          “报错后重来”指工具返回错误之后紧接着的那次模型调用，三个模型合计 {cny(retry, { digits: 2 })}，占实付的 {pct(retry / paid, 1)}。
          {recon && recon.failed_calls > 0
            ? ` 另有 ${recon.failed_calls} 次请求没有成功（平台返回 5xx，或转发等到超时），账本里照样留了记录，有没有被计费见“对账”。`
            : " 全程没有平台侧失败的请求。"}
          {retry / paid < 0.05 ? "重试在这次实测里是小头；" : ""}在限流严重或网络不稳的线上环境，这一项会更高，算法不变。
        </div>
      </Figure>
    </section>
  );
}
