import { motion } from "motion/react";
import { cny, pct } from "../lib/format";
import type { ModelSummary, Summary } from "../lib/types";
import { More, useDrawer } from "./Drawer";
import { assumptionsDrawer, basisDrawer } from "./drawers";
import { HERO, Hero } from "./Hero";
import { EASE, Num, Tag } from "./ui";

interface Parts {
  fee: number;
  handoff: number;
  rework: number;
  comp: number;
}
const parts = (m: ModelSummary): Parts => {
  const b = m.breakdown;
  return { fee: b.model_on_success + b.model_on_failure, handoff: b.handoff_planned + b.handoff_failure, rework: b.rework, comp: b.compensation };
};
const PART_LABEL: [keyof Parts, string][] = [
  ["fee", "模型费"],
  ["handoff", "人工接手"],
  ["rework", "返工"],
  ["comp", "赔偿"],
];

/** 第 01 节：先给答案。三个模型并排，一眼看出账单上的价和办成一单的价不是一回事 */
export function Conclusion({ summary }: { summary: Summary }) {
  const open = useDrawer();
  const ms = summary.models;
  const human = summary.params.human_baseline.value;
  const best = ms.reduce((a, b) => (b.breakdown.per_done! < a.breakdown.per_done! ? b : a));
  const cheapest = ms.reduce((a, b) => (b.ladder.paid_per_task < a.ladder.paid_per_task ? b : a));
  const shares = ms.map((m) => parts(m).fee / m.breakdown.total);
  const maxPer = Math.max(...ms.map((m) => m.breakdown.per_done!));
  const priceRatio = best.ladder.paid_per_task / cheapest.ladder.paid_per_task;
  // 第 3 条与 05 同一个例子：DeepSeek-V3.2 的降价和改单前规则校验（在实测写操作上重放）
  const lv = ms.find((m) => m.run === HERO)!;
  const save10 = (parts(lv).fee * 0.1) / lv.n;
  const g = summary.guard.runs[HERO];
  const saveGuard = (lv.breakdown.per_done ?? 0) - g.per_done;
  const others = ms.filter((m) => m.run !== HERO && summary.guard.runs[m.run].caught.length === 0);
  const ci = best.cpst_ci;

  return (
    <section className="sec sec-answer" id="answer" aria-labelledby="answer-title">
      <Hero summary={summary} />

      <h2 className="board-title">三个模型的明细</h2>
      <div className="board" role="table" aria-label="三个模型的实测结果">
        <div className="board-row board-head" role="row">
          <div role="columnheader" />
          {ms.map((m) => (
            <div key={m.run} role="columnheader" className={`board-col${m.run === best.run ? " best" : ""}`}>
              <b>
                {m.name}
                {m.run === best.run && <span className="best-mark">本次综合成本最低</span>}
              </b>
              <span>
                {m.tier} · 输入 ¥{m.price.input} / 输出 ¥{m.price.output}（每百万 token）
              </span>
            </div>
          ))}
        </div>

        <div className="board-row" role="row">
          <div role="rowheader" className="board-label">
            账单上每单的模型费 <Tag kind="real" />
            <small>按公开价目表实付，折扣系数 1；已含没办成的单和报错后重试的调用</small>
          </div>
          {ms.map((m) => (
            <div key={m.run} role="cell" className="board-cell">
              <span className="num mid">{cny(m.ladder.paid_per_task)}</span>
              <span className="cell-sub">
                50 单里：没办成的单 {cny(m.model_cost.on_failure, { digits: 2 })} · 重试 {m.model_cost.retry === 0 ? "无" : cny(m.model_cost.retry, { digits: m.model_cost.retry < 0.01 ? 3 : 2 })}
              </span>
            </div>
          ))}
        </div>

        <div className="board-row" role="row">
          <div role="rowheader" className="board-label">
            Agent 按规则办对 <Tag kind="real" />
            <small>含按规则转人工；括号内为全程无人工</small>
          </div>
          {ms.map((m) => (
            <div key={m.run} role="cell" className="board-cell">
              <span className="num mid">{pct(m.success_rate)}</span>
              <span className="dim">（{pct(m.outcomes.resolved / m.n)}）</span>
            </div>
          ))}
        </div>

        <div className="board-row" role="row">
          <div role="rowheader" className="board-label">
            办错的单 <Tag kind="real" />
            <small>Agent 改错了订单，且报告已办成</small>
          </div>
          {ms.map((m) => (
            <div key={m.run} role="cell" className="board-cell">
              <span className="num mid">{m.outcomes.wrong_action}</span>
              <span className="dim"> / {m.n} 单</span>
            </div>
          ))}
        </div>

        <div className="board-row board-key" role="row">
          <div role="rowheader" className="board-label">
            每成功完成一单的综合成本 <Tag kind="assume">含假设单价</Tag>
            <small>全部花费 ÷ 最终办成的单数</small>
          </div>
          {ms.map((m, i) => {
            const ps = parts(m);
            const w = (m.breakdown.per_done! / maxPer) * 100;
            return (
              <div key={m.run} role="cell" className={`board-cell key${m.run === best.run ? " best" : ""}`}>
                <span className="num big">
                  <Num value={m.breakdown.per_done!} from={0} delay={0.15 + i * 0.12} duration={1.1} format={(v) => cny(v, { digits: 2 })} />
                </span>
                <div className="mini" aria-hidden>
                  <motion.div className="mini-bar" style={{ width: `${w}%` }} initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }} transition={{ duration: 1, delay: 0.2 + i * 0.12, ease: EASE }}>
                    {PART_LABEL.map(([k]) => (
                      <i key={k} className={`seg-${k}`} style={{ flexGrow: ps[k] }} />
                    ))}
                  </motion.div>
                  <span className="mini-human" style={{ left: `${(human / maxPer) * 100}%` }} />
                </div>
                <span className="dim small">
                  50 单区间 {cny(m.cpst_ci?.[0] ?? null, { digits: 2 })}–{cny(m.cpst_ci?.[1] ?? null, { digits: 2 })}
                </span>
              </div>
            );
          })}
        </div>

        <div className="board-row" role="row">
          <div role="rowheader" className="board-label">
            与纯人工 ¥{human}/单 相比 <Tag kind="assume">推算</Tag>
            <small>运营口径 ROI，不含研发与集成投入</small>
          </div>
          {ms.map((m) => {
            const d = m.breakdown.per_done! - human;
            return (
              <div key={m.run} role="cell" className="board-cell">
                <span className={`num mid${d < 0 ? " good" : ""}`}>{d < 0 ? `省 ${cny(-d, { digits: 2 })}` : `多 ${cny(d, { digits: 2 })}`}</span>
                <span className="dim"> · ROI {m.roi! > 0 ? "+" : "−"}{Math.abs(m.roi! * 100).toFixed(0)}%</span>
              </div>
            );
          })}
        </div>

        <div className="board-foot">
          <div className="legend">
            {PART_LABEL.map(([k, label]) => (
              <span key={k}>
                <i className={`seg-${k}`} />
                {label}
              </span>
            ))}
            <span>
              <i className="human" />
              纯人工 ¥{human}
            </span>
          </div>
          <p>
            人工兜底后 50 单全部办成，这是假设。若只除以 Agent 按规则办对的单数（研发口径）：
            {ms.map((m, i) => (
              <span key={m.run}>
                {i ? "、" : " "}
                {m.name} {cny(m.ladder.full_per_success, { digits: 2 })}
              </span>
            ))}
            。
          </p>
        </div>
      </div>

      <ol className="findings">
        <li>
          <span className="f-no">1</span>
          <h3>成本主要不在账单上</h3>
          <p>
            模型费占综合成本的 {pct(Math.min(...shares), 1)}–{pct(Math.max(...shares), 1)}；其余是人工接手、返工和赔偿。只看账单，会把注意力放在最小的那一块上。
          </p>
        </li>
        <li>
          <span className="f-no">2</span>
          <h3>本次测试中，单价最高的模型综合成本最低</h3>
          <p>
            {best.name} 账单上每单 {cny(best.ladder.paid_per_task)}，约为 {cheapest.name} 的 {priceRatio.toFixed(0)} 倍；但办错的单最少（{best.outcomes.wrong_action} 单），每成功完成一单 {cny(best.breakdown.per_done, { digits: 2 })}。50 单样本的区间较宽（{cny(ci?.[0] ?? null, { digits: 2 })}–{cny(ci?.[1] ?? null, { digits: 2 })}，跨过纯人工的 ¥{human}），这个排序需要更大的样本确认。
          </p>
        </li>
        <li>
          <span className="f-no">3</span>
          <h3>减少办错，比降价省得多</h3>
          <p>
            以 {lv.name} 为例：模型降价 10%，每单省 {cny(save10, { digits: 2 })}；改单前加政策规则校验，{lv.outcomes.wrong_action} 单办错里拦下 {g.caught.length} 单，每单省 {cny(saveGuard, { digits: 2 })}；只查不改、要改单的都转人工，每单降到 {cny(g.readonly_per_done, { digits: 2 })} <Tag kind="whatif" />。
            {others.length > 0 && <>{others.length === ms.length - 1 ? "另两个模型" : others.map((m) => m.name).join("、")}的办错规则拦不住，要靠换模型或改提示词。</>}
          </p>
        </li>
      </ol>

      <div className="answer-foot">
        <div className="basis-line">
          <Tag kind="real" />
          <Tag kind="assume" />
          <Tag kind="sim" />
          <Tag kind="whatif" />
          <Tag kind="verify" />
          <More onClick={() => open(basisDrawer())}>每类数字覆盖什么</More>
          <More onClick={() => open(assumptionsDrawer(summary))}>五个假设单价的依据</More>
        </div>
        <div className="jump">
          <a href="#map">看一次调用怎样影响整批成本 ↓</a>
          <a href="#plan">四周落地计划 ↓</a>
        </div>
      </div>
    </section>
  );
}
