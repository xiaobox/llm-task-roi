import type { Summary } from "../lib/types";
import { Scope, SecHead } from "./ui";
import { NODES } from "./Tech";

/** 每周在做 06 里的哪几个新增部件（一个部件可以跨几周）；测试核对与 06 部件卡上写的时间一致 */
export const WEEK_PARTS: string[][] = [
  ["gw", "ledger", "settle"],
  ["events", "settle"],
  ["settle", "guard"],
  ["guard", "board"],
];
const SHORT: Record<string, string> = { gw: "记账网关", ledger: "调用账本", settle: "结算对账", events: "结果回写", guard: "改单前校验", board: "看板报警" };
const PART_IDS = [...new Set(WEEK_PARTS.flat())];
const nameOf = (id: string) => NODES.find((n) => n.id === id)!.name;
const stateOf = (id: string, i: number) => (WEEK_PARTS[i].includes(id) ? "now" : WEEK_PARTS.slice(0, i).some((w) => w.includes(id)) ? "done" : "");

const WEEKS: { t: string; sub: string; do: string; ok: string }[] = [
  {
    t: "把分子做实",
    sub: "不动业务系统",
    do: "在模型调用前加一层记账转发，每次调用带上工单号；每天和平台账单对一次。",
    ok: "连续 3 天，账本与平台账单按“天 × 密钥 × 模型”逐行相减，差额为 0；没带工单号的调用单列，并说清来源。",
  },
  {
    t: "定下“办成”",
    sub: "和业务方一起",
    do: "把每类工单办成的标准写成能用业务数据判断的规则；接通结果回写；定人工、返工、赔偿三个单价的出处。",
    ok: "抽 100 单人工复核，规则判定与人工结论的一致率达到双方事先约定的门槛；三个单价都能指到工时或赔付记录。",
  },
  {
    t: "回放真实工单",
    sub: "离线，不影响线上",
    do: "用脱敏的历史工单回放候选模型，以及改单前的规则校验，算出每成功完成一单的成本。",
    ok: "每个候选方案至少 500 单，给出每成功完成一单的成本和区间；任何一个数都能点到单、点到调用。",
  },
  {
    t: "上线看板",
    sub: "第一次小流量对比",
    do: "看板每天出初报和终值，缓存命中率等报警上线；一个改动先放 5%–10% 的流量。",
    ok: "看板上任意一天的数能下钻到调用和账单行；对比的改动过了 7 天窗口，用终值给出放量或回退的结论。",
  },
];

const THEIRS = ["能在模型调用前加一层转发，或接入记账 SDK", "脱敏的历史工单，至少 500 单，带最终处理结果", "坐席工时和人力成本、客诉赔付记录", "一位业务负责人，第 2 周一起定“办成”的判据", "平台费用明细的导出权限"];
const OURS = ["记账网关和每日对账（已有可运行的原型）", "“办成”判据和改单前规则校验的初版", "回放与计算管线、看板", "每周一份验收报告，对照上面的标准逐条过"];
const BOUNDS = [
  "运营口径：不含研发与系统集成的一次性投入，也不含固定基础设施。",
  "本页的数来自公开评测集（τ-bench 航司场景）的 150 单，不外推到贵司业务；结论以贵司工单的回放为准。",
  "规则校验能拦下多少，取决于贵司的规则能否事先判定。",
  "价格按公开价目表计；企业折扣按合同另计，在公式里是一个系数。",
];

/** 第 09 节：四周落地，每周一条能验收的标准；两边各出什么；边界 */
export function Plan({ summary }: { summary: Summary }) {
  const n = summary.models.reduce((a, m) => a + m.n, 0);
  return (
    <section className="sec sec-plan" id="plan" aria-labelledby="plan-t">
      <SecHead id="plan" />

      <div className="wk-lead">
        <span>每张卡里的六个方块是 06 技术方案里的新增部件</span>
        <ul className="wk-parts wk-key" aria-hidden="true">
          <li className="now">本周在做</li>
          <li className="done">之前已做好</li>
          <li>还没开始</li>
        </ul>
      </div>
      <ol className="wk">
        {WEEKS.map((w, i) => (
          <li key={w.t}>
            <p className="wk-no">
              <span className="num">{String(i + 1).padStart(2, "0")}</span>
              <span>第 {i + 1} 周</span>
            </p>
            <h3>{w.t}</h3>
            <p className="wk-sub">{w.sub}</p>
            <ul className="wk-parts" aria-label={`第 ${i + 1} 周在做：${WEEK_PARTS[i].map(nameOf).join("、")}`}>
              {PART_IDS.map((id) => (
                <li key={id} className={stateOf(id, i)} title={nameOf(id)}>
                  {SHORT[id]}
                </li>
              ))}
            </ul>
            <p className="wk-do">{w.do}</p>
            <div className="wk-ok">
              <b>验收</b>
              <p>{w.ok}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="pv">
        <div>
          <h3>贵司提供</h3>
          <ul>
            {THEIRS.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
        <div>
          <h3>方案方提供</h3>
          <ul>
            {OURS.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
        <div className="pv-b">
          <h3>边界</h3>
          <ul>
            {BOUNDS.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      </div>

      <div className="end">
        <p className="end-l">
          账单告诉您花了多少。
          <br />
          这套方案告诉您：每成功完成一单花了多少、钱花在哪、先改哪一处，而且每个数都查得到底。
        </p>
        <div className="end-a">
          <p className="end-next-h">下一步，从一类工单开始</p>
          <ol className="end-next">
            <li>
              <b>选一类</b>工单，比如退票；准备 500 单脱敏的历史记录，和坐席工时、客诉赔付的口径
            </li>
            <li>
              <b>第 1 周</b>只接记账网关，不动业务系统；连续 3 天和平台账单对平
            </li>
            <li>
              <b>第 4 周末</b>对照上面四条验收标准，决定放量、调整还是停下
            </li>
          </ol>
          <p>本页的 {n} 单都是在公开模型平台上真实跑出来的，每个数都能逐级查到对话、调用和账单。</p>
          <a className="end-btn ghost" href="#answer">
            回到开头 ↑
          </a>
        </div>
      </div>
      <Scope id="plan" />
    </section>
  );
}
