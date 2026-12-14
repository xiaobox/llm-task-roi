import { MonthCharts } from "../charts/lines";
import { Figure } from "../charts/parts";
import type { Loadable } from "../lib/data";
import { roi } from "../lib/calc";
import { cny, int, pct, signedPct, wan } from "../lib/format";
import type { Month, Summary } from "../lib/types";

export function Live({ month, summary }: { month: Loadable<Month>; summary: Summary }) {
  const nameOf = (model: string) => summary.models.find((m) => m.model === model)?.name ?? model;
  return (
    <section className="chapter" id="live">
      <h2>上线以后：同一天的成本会被报三次，越往后越准</h2>
      <div className="prose">
        <p>
          实验里每个任务都有标准答案，成没成当场就知道。线上没有。一单在今天正常结束，要等几天客户没有回来找，才能认它是办成了。所以线上的“办成一单的全成本”有个结算过程，同一天的数字至少看三次：
        </p>
        <ul>
          <li>
            <strong>当日初报。</strong>把正常结束的会话都当作办成，只算当天已经发生的人工接手。出得快，系统性偏低。
          </li>
          <li>
            <strong>滚动修正。</strong>之后每天，把新暴露的问题（同一订单再次来访、人工改单、投诉、退款差错）记回任务发生的那一天，那天的数字跟着上调。
          </li>
          <li>
            <strong>终值。</strong>过了归因窗口（这里取 7 天）不再变动，才是能拿去和财务对的数。
          </li>
        </ul>
        <p>下面用实测的 {summary.models.reduce((a, m) => a + m.n, 0)} 个任务当作样本池，模拟一个月的线上流量，演示这三个数怎么走，以及两类最该盯的事件长什么样。</p>
      </div>

      {month.status === "loading" && (
        <div className="state">
          正在读取模拟数据。
          <div className="skeleton" />
        </div>
      )}
      {month.status === "error" && (
        <div className="state">
          模拟数据没有读出来：{month.message}。
          <button className="btn" onClick={month.retry}>
            重新读取
          </button>
        </div>
      )}
      {month.status === "ready" && <MonthBody month={month.data} nameOf={nameOf} baseline={summary.params.human_baseline.value} />}

      <div className="prose block">
        <h3>线上没有标准答案，“办成”靠三路信号拼出来</h3>
        <ul>
          <li>
            <strong>业务系统的事实。</strong>订单状态、退款流水、工单是否关闭。这是主信号，对应实验里的“订单最终状态”。
          </li>
          <li>
            <strong>窗口期内的反向事件。</strong>同一客户同一订单 7 天内再次来访、人工改过这张订单、发生投诉或补偿。出现任何一个，这一单就从“办成”改判，并把后续的人工和赔偿记到它头上。
          </li>
          <li>
            <strong>抽检。</strong>每天随机抽一小部分正常结束的会话，由质检人员或裁判模型复核，用来估计前两路漏掉的比例，也用来校准裁判模型本身。
          </li>
        </ul>
        <h3>看板上放什么，什么情况报警</h3>
      </div>

      <figure className="fig">
        <div className="table-scroll">
          <table className="data" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th>指标</th>
                <th>为什么看它</th>
                <th>报警条件</th>
                <th>报警后先查什么</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>办成一单的全成本（终值），以及它对比纯人工的 ROI</td>
                <td>客户问的那个数，按周看趋势</td>
                <td>连续两周上升，或超过纯人工基线</td>
                <td>拆成模型费和失败代价，看是哪一头在涨</td>
              </tr>
              <tr>
                <td>初报与终值的差</td>
                <td>隐性失败有多少。差越大，当天的报表越不可信</td>
                <td>差距比上月同期扩大一半以上</td>
                <td>按失败类型和业务类型下钻到具体会话</td>
              </tr>
              <tr>
                <td>缓存命中率</td>
                <td>模型费的最大杠杆，而且会被一次改动悄悄打掉</td>
                <td>日环比下降超过 10 个百分点</td>
                <td>最近一次系统提示、工具定义的发布记录</td>
              </tr>
              <tr>
                <td>每任务调用次数、每任务输入量</td>
                <td>Agent 在绕圈子，或上下文在膨胀</td>
                <td>高于基线 30%</td>
                <td>调用次数最多的那几单的对话记录</td>
              </tr>
              <tr>
                <td>转人工率（分该转和不该转）</td>
                <td>不该转的那部分是纯浪费</td>
                <td>不该转的占比上升</td>
                <td>抽检结论，业务规则是否有变</td>
              </tr>
              <tr>
                <td>账本与账单的差额</td>
                <td>分子是否可信</td>
                <td>日差额超过 1%</td>
                <td>“对账”一章列的四种原因</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="fig-note">报警阈值是起步时的建议值，跑满一个月有了自己的基线之后要重新定。</div>
      </figure>

      <div className="prose block">
        <h3>换模型、改提示词之前，先在小流量上比</h3>
        <p>
          每次发布（换模型、改系统提示、加工具）都打上版本号，记进每一次调用。新版本先放 5% 到 10% 的流量，和旧版本同期比“办成一单的全成本”，等过了归因窗口、终值出来再决定要不要放量。只看当日初报就放量，等于只看了模型费。
        </p>
      </div>
    </section>
  );
}

function MonthBody({ month, nameOf, baseline }: { month: Month; nameOf: (m: string) => string; baseline: number }) {
  const days = month.days;
  const settled = days.filter((d) => d.settled);
  const before = settled.filter((d) => d.day < month.switch.day);
  const after = settled.filter((d) => d.day >= month.switch.day && !d.incident);
  const avg = (ds: typeof days, f: (d: (typeof days)[number]) => number) => {
    const vol = ds.reduce((a, d) => a + d.volume, 0);
    return vol ? ds.reduce((a, d) => a + f(d) * d.volume, 0) / vol : 0;
  };
  const cBefore = avg(before, (d) => d.cpst_final);
  const cAfter = avg(after, (d) => d.cpst_final);
  const gap = avg(settled, (d) => d.cpst_final) / avg(settled, (d) => d.cpst_first);
  const inc = days.filter((d) => d.incident);
  const ref = days.filter((d) => d.model === inc[0]?.model && !d.incident);
  const mBase = avg(ref, (d) => d.model_cost_per_task);
  const mInc = avg(inc, (d) => d.model_cost_per_task);
  const extra = inc.reduce((a, d) => a + (d.model_cost_per_task - mBase) * d.volume, 0);
  const cIncFirst = avg(inc, (d) => d.cpst_first);
  const cRefFirst = avg(ref, (d) => d.cpst_first);
  const volAfter = after.reduce((a, d) => a + d.volume, 0) / Math.max(1, after.length);
  const saved = (cBefore - cAfter) * volAfter * 30;

  return (
    <>
      <Figure
        tag="sim"
        title={`一个月的看板：第 ${month.switch.day} 天换模型，第 ${month.incident.days[0]} 到 ${month.incident.days[month.incident.days.length - 1]} 天缓存出事故`}
        sub={`每天约 ${int(month.base_volume)} 单，从实测任务里有放回抽样。隐性失败在之后 0 到 ${month.attribution_window_days} 天内陆续暴露。站在第 ${days.length} 天收盘时回看。`}
        note={`模拟数据，用途是演示看板的读法，不是对任何真实业务的预测。随机种子 ${month.seed}，仓库里可以重跑出同一张图。`}
      >
        <MonthCharts month={month} nameOf={nameOf} baseline={baseline} />
      </Figure>
      <div className="prose block">
        <p>ROI 不用另画一张图：它等于（纯人工 − 办成一单的全成本）÷ 办成一单的全成本，黑线在“纯人工”那条横线下面就是正的，离得越远越高。把鼠标放到图上，每天的 ROI 在浮层里。这张图里有三件事：</p>
        <ol>
          <li>
            <strong>初报低估了多少。</strong>已结算的日子里，终值平均是当日初报的 <span className="num">{gap.toFixed(1)}</span> 倍。灰色虚线和黑线之间的那一段，就是当天看不见、过几天才冒出来的钱。最近 {month.attribution_window_days} 天的黑线还会继续往上走。
          </li>
          <li>
            <strong>换模型值不值，要等终值。</strong>第 {month.switch.day} 天从 {nameOf(month.switch.from)} 换成 {nameOf(month.switch.to)}，每任务模型费从 {cny(avg(before, (d) => d.model_cost_per_task))} 变成 {cny(avg(after, (d) => d.model_cost_per_task))}。只看账单，
            {avg(after, (d) => d.model_cost_per_task) > avg(before, (d) => d.model_cost_per_task) ? "这是一次涨价" : "这是一次降价"}。办成一单的全成本终值从 {cny(cBefore, { digits: 2 })} 变成 {cny(cAfter, { digits: 2 })}
            ，对比纯人工的 ROI 从 {signedPct(roi(cBefore, baseline))} 变成 {signedPct(roi(cAfter, baseline))}
            {cAfter < cBefore ? `。按换后的日均量折算，每月少花约 ${wan(saved)}。` : `，每单反而多花 ${cny(cAfter - cBefore, { digits: 2 })}。这次切换不该做。`}
          </li>
          <li>
            <strong>缓存事故只有模型费看得见。</strong>第 {month.incident.days.join("、")} 天命中率从 {pct(avg(ref, (d) => d.cache_hit_rate))} 掉到 {pct(avg(inc, (d) => d.cache_hit_rate))}，每任务模型费从 {cny(mBase)} 涨到 {cny(mInc)}，两天多花约 {cny(extra, { digits: 0 })}。同期办成一单的全成本初报从 {cny(cRefFirst, { digits: 2 })} 变成 {cny(cIncFirst, { digits: 2 })}，混在日常波动里不起眼。所以缓存命中率要单独设报警，不能指望总成本曲线把它带出来。
          </li>
        </ol>
      </div>
    </>
  );
}
