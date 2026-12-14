import { CompositionBars } from "../charts/bars";
import { Figure, ModelName } from "../charts/parts";
import { roi } from "../lib/calc";
import { cny, pct, times } from "../lib/format";
import { COST_PARTS, modelStyle } from "../lib/theme";
import type { Breakdown, ModelSummary, Params, Summary } from "../lib/types";

type Item = { model: ModelSummary; b: Breakdown };

const range = (xs: number[], digits = 0) => {
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  return pct(lo, digits) === pct(hi, digits) ? pct(lo, digits) : `${pct(lo, digits)}–${pct(hi, digits)}`;
};
const failureCost = (b: Breakdown) => COST_PARTS.filter((p) => p.failure).reduce((a, p) => a + p.value(b), 0);
const modelCost = (b: Breakdown) => b.model_on_success + b.model_on_failure;

export function Answer({ summary, base, params }: { summary: Summary; base: Item[]; params: Params }) {
  const ranked = [...base].sort((a, b) => (a.b.per_done ?? 0) - (b.b.per_done ?? 0));
  const best = ranked[0];
  const worst = ranked[ranked.length - 1];
  const byPrice = [...base].sort((a, b) => a.model.price.input - b.model.price.input);
  const cheapest = byPrice[0];
  const priciest = byPrice[byPrice.length - 1];
  const cheapestRank = ranked.findIndex((i) => i.model.run === cheapest.model.run) + 1;
  const be = summary.breakeven.find((p) => p.cheap === cheapest.model.run && p.rich === best.model.run);
  const overHuman = ranked.filter((i) => (i.b.per_done ?? 0) > params.human_baseline);
  const l = cheapest.model.ladder;
  const bestRoi = roi(best.b.per_done, params.human_baseline);
  const halfWidth = Math.max(...base.map((i) => (i.model.success_ci[1] - i.model.success_ci[0]) / 2));
  const overlap = (a: ModelSummary, b: ModelSummary) => a.success_ci[0] <= b.success_ci[1] && b.success_ci[0] <= a.success_ci[1];
  const separated: [ModelSummary, ModelSummary][] = [];
  for (let i = 0; i < base.length; i++) for (let j = i + 1; j < base.length; j++) if (!overlap(base[i].model, base[j].model)) separated.push([base[i].model, base[j].model]);
  const modelShareMax = Math.max(...base.map((i) => modelCost(i.b) / i.b.total));
  const wrongCost = params.rework_cost + params.compensation;
  // 最省的那个模型，全成本的区间有没有跨过纯人工
  const bestCi = best.model.cpst_ci;
  const bestStraddles = bestCi !== null && bestCi[0] < params.human_baseline && bestCi[1] > params.human_baseline;
  // 两种分母（Agent 成功数 / 最终办成数）下，排名和“比人工省还是贵”是否一致
  const perSuccess = (i: (typeof base)[number]) => (i.b.n_success ? i.b.total / i.b.n_success : Infinity);
  const sameRank = [...base].sort((a, b) => perSuccess(a) - perSuccess(b)).every((i, k) => i.model.run === ranked[k].model.run);
  const flipped = base.filter((i) => perSuccess(i) > params.human_baseline !== (i.b.per_done ?? 0) > params.human_baseline);
  const ho = summary.handoff_overlap;

  return (
    <section className="chapter" id="answer">
      <h2>结论：账单上的钱，只是办成一单的一小部分</h2>
      <blockquote className="ask">
        每个月都有模型计费账单，但我更想知道，综合考虑价格、折扣，再算上那些失败的、反复重试和需要人工返工的任务，平均每成功完成一项业务任务，我们到底花了多少钱。
        <footer>一位企业客户的提问</footer>
      </blockquote>

      <ol className="findings">
        <li>
          <span>
            同一批任务，算法不同，结果差 <b className="num">{times((l.full_per_done ?? 0) / l.paid_per_task)}</b>。以标价最低的 {cheapest.model.name} 为例：照价目表估，每个任务 <b className="num">{cny(l.list_per_task)}</b>；看账单，实付{" "}
            <b className="num">{cny(l.paid_per_task)}</b>；只算 Agent 办成的，每单 <b className="num">{cny(l.paid_per_success)}</b>；把没办成之后的人工、返工和赔偿也算进去，每办成一单 <b className="num">{cny(l.full_per_done)}</b>。
            <span className="why">最后一个数才是客户问的那个数。前三个只用账单就能算出来，也都偏低。</span>
          </span>
        </li>
        <li>
          <span>
            模型费只占办成一单全成本的 <b className="num">{range(base.map((i) => modelCost(i.b) / i.b.total), 1)}</b>；失败带来的人工接手、返工和赔偿占 <b className="num">{range(base.map((i) => failureCost(i.b) / i.b.total))}</b>。
            <span className="why">模型费打九折，省下的是小头的一成。成功率提高一个点，动的是大头。两者差多少倍，见“换成你的数”。</span>
          </span>
        </li>
        <li>
          {cheapest.model.run === best.model.run ? (
            <span>
              这一次，标价最低的 {cheapest.model.name} 也是全成本最低的（每办成一单 <b className="num">{cny(best.b.per_done)}</b>）。
              <span className="why">原因是它的成功率没有输给贵的模型，不是因为它便宜。成功率一旦落后，结论会反过来，见“换成你的数”里的打平点。</span>
            </span>
          ) : (
            <span>
              标价最低的不是最省的。{cheapest.model.name} 的输入单价是 {priciest.model.name} 的 <b className="num">{pct(cheapest.model.price.input / priciest.model.price.input)}</b>，全成本在 {base.length} 个模型里排第 {cheapestRank}（
              <b className="num">{cny(cheapest.b.per_done)}</b>）；最低的是 {best.model.name}（<b className="num">{cny(best.b.per_done)}</b>），最高的是 {worst.model.name}（<b className="num">{cny(worst.b.per_done)}</b>）。
              <span className="why">
                {be && be.required_success_rate !== null
                  ? `${cheapest.model.name} 的成功率要到 ${pct(be.required_success_rate, 1)} 才和 ${best.model.name} 打平，实测是 ${pct(be.observed)}。`
                  : `按现在的人工和赔偿成本，${cheapest.model.name} 的成功率即使到 100% 也追不上 ${best.model.name}。`}
              </span>
            </span>
          )}
        </li>
        <li>
          <span>
            和纯人工（假设每单 {cny(params.human_baseline, { digits: 0 })}）比，{best.model.name} 每单{bestRoi !== null && bestRoi >= 0 ? "省" : "多花"} <b className="num">{cny(Math.abs(params.human_baseline - (best.b.per_done ?? 0)))}</b>
            {bestRoi !== null && bestRoi > 0 && (
              <>
                ，相当于每花 1 元省下 <b className="num">{bestRoi.toFixed(1)}</b> 元
              </>
            )}
            {overHuman.length > 0 && <>；{overHuman.map((i) => i.model.name).join("、")} 算下来比纯人工还贵</>}。
            <span className="why">
              {overHuman.length > 0
                ? `比人工贵的原因不在模型费，在办错之后的返工和赔偿：办错一单要付 ${cny(wrongCost, { digits: 0 })}，抵得上 ${Math.round(wrongCost / params.human_baseline)} 单的人工。`
                : `${base.length} 个模型都比纯人工省，差别在省多少。`}
              {bestStraddles && bestCi && bestRoi !== null && bestRoi >= 0
                ? ` ${best.model.name} 的“省”还没有站稳：它全成本的 95% 区间是 ${cny(bestCi[0], { digits: 2 })} 到 ${cny(bestCi[1], { digits: 2 })}，跨过了纯人工的 ${cny(params.human_baseline, { digits: 0 })}。`
                : ""}{" "}
              人工、返工、赔偿这几个数是假设值，可以改成你自己的。
            </span>
          </span>
        </li>
        <li>
          <span>
            每个模型只跑了 {base[0].model.n} 个任务，成功率的 95% 区间最宽有正负 <b className="num">{(halfWidth * 100).toFixed(0)}</b> 个百分点。
            <span className="why">
              {separated.length === 0
                ? "几个模型的区间互相重叠，上面的排名是这一次实测的结果，换一批任务可能变。"
                : `${separated.map(([a, b]) => `${a.name} 和 ${b.name}`).join("、")} 的区间不重叠，这个差距站得住；其余的排名换一批任务可能变。`}
              不随样本变的是算法，和“先看成功率、再看单价”这个顺序。
            </span>
          </span>
        </li>
      </ol>

      <Figure
        tag="assume"
        title="办成一单的钱花在哪：灰色是没出错时的开销，红色是失败带来的"
        sub={`${base.length} 个模型各 ${base[0].model.n} 个任务，金额摊到每一单。人工接手 ${cny(params.handoff_cost, { digits: 0 })}、返工 ${cny(params.rework_cost, { digits: 0 })}、赔偿 ${cny(params.compensation, { digits: 0 })} 是假设值。`}
        note={
          <>
            “转人工（结果无误）”指 Agent 把单转给了人工、订单最终状态和标准答案一致。这笔人工钱不算失败，但也随模型变：出现过这种情况的 {ho.any} 个任务里，{base.length} 个模型都转了人工的只有 {ho.all} 个，有 {ho.resolved_elsewhere} 个被别的模型不转人工就办成了。{" "}
            {modelShareMax < 0.1 && "最左边的深灰色是模型费，窄得快看不见，因为它每单只有几分到几毛钱。"}
          </>
        }
      >
        <CompositionBars items={base} baseline={params.human_baseline} />
      </Figure>

      <Figure
        tag="real"
        title="五种算法，最后一种才是客户问的那个数"
        sub="单位：元。前三行只用账单就能算；后两行还需要知道每个任务的结果，以及失败之后花了多少人工。最后一行下面的小字是 95% 区间。"
        note={
          <>
            倒数第二行是“单个成功任务成本”最常见的写法：全部花费除以 Agent 自己办成的单数。它把人工办完的那些单的钱算进了分子，却没把这些单算进分母，所以比最后一行高。这一次两种分母下，模型的排名{sameRank ? "一样" : "不一样"}，
            {flipped.length === 0 ? "和纯人工比谁省谁贵也一样" : `${flipped.map((i) => i.model.name).join("、")} 和纯人工比的结论会反过来`}。为什么用最后一行，见“口径”。
          </>
        }
      >
        <div className="table-scroll">
          <table className="data" style={{ minWidth: 640 }}>
            <thead>
              <tr>
                <th>算法</th>
                {base.map((i) => (
                  <th key={i.model.run} className="r">
                    <ModelName name={i.model.name} color={modelStyle(i.model.run).color} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  照价目表估
                  <small>全部输入按输入单价算，不考虑缓存</small>
                </td>
                {base.map((i) => (
                  <td key={i.model.run} className="r">
                    {cny(i.model.ladder.list_per_task)}
                  </td>
                ))}
              </tr>
              <tr>
                <td>
                  账单 ÷ 任务数
                  <small>实付，缓存命中的部分按缓存价</small>
                </td>
                {base.map((i) => (
                  <td key={i.model.run} className="r">
                    {cny(i.model.ladder.paid_per_task)}
                  </td>
                ))}
              </tr>
              <tr>
                <td>
                  账单 ÷ Agent 成功数
                  <small>失败任务花的模型费摊到成功任务上</small>
                </td>
                {base.map((i) => (
                  <td key={i.model.run} className="r">
                    {cny(i.model.ladder.paid_per_success)}
                  </td>
                ))}
              </tr>
              <tr>
                <td>
                  全部花费 ÷ Agent 成功数
                  <small>加上人工接手、返工、赔偿；分母只算 Agent 自己办成的</small>
                </td>
                {base.map((i) => (
                  <td key={i.model.run} className="r">
                    {cny(i.model.ladder.full_per_success)}
                  </td>
                ))}
              </tr>
              <tr className="emph">
                <td>
                  办成一单的全成本
                  <small>全部花费（含人工接手、返工、赔偿）÷ 最终办成的单数</small>
                </td>
                {base.map((i) => (
                  <td key={i.model.run} className={`r${i.model.run === best.model.run ? " best" : ""}`}>
                    {cny(i.b.per_done)}
                    {i.model.cpst_ci && (
                      <small className="num">
                        {i.model.cpst_ci[0].toFixed(2)}–{i.model.cpst_ci[1].toFixed(2)}
                      </small>
                    )}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </Figure>
    </section>
  );
}
