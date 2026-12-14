// 与 pipeline/metrics.py 同一套口径。两边共用 tests/vectors/metrics.json 校验。
import type { Breakdown, Outcome, Params, Row } from "./types";

export const SUCCESS: ReadonlySet<Outcome> = new Set<Outcome>(["resolved", "correct_handoff"]);

/** 一个任务结束后还要付的人工钱：[规则内转人工, 失败后接手, 返工, 赔偿] */
export function humanCost(outcome: Outcome, p: Params): [number, number, number, number] {
  if (outcome === "resolved") return [0, 0, 0, 0];
  if (outcome === "correct_handoff") return [p.handoff_cost, 0, 0, 0];
  if (outcome === "wrong_action") return [0, 0, p.rework_cost, p.compensation];
  return [0, p.handoff_cost, 0, 0];
}

/** 分子分母配对：模型费 ÷ Agent 成功数；全部花费 ÷ 最终办成数（本场景即任务总数） */
export function cpst(rows: Row[], p: Params): Breakdown {
  let nSuccess = 0, onSuccess = 0, onFailure = 0, planned = 0, failed = 0, rework = 0, compensation = 0;
  for (const [outcome, cost] of rows) {
    if (SUCCESS.has(outcome)) {
      nSuccess += 1;
      onSuccess += cost * p.discount;
    } else {
      onFailure += cost * p.discount;
    }
    const [hp, hf, r, c] = humanCost(outcome, p);
    planned += hp;
    failed += hf;
    rework += r;
    compensation += c;
  }
  const total = onSuccess + onFailure + planned + failed + rework + compensation;
  return {
    n: rows.length,
    n_success: nSuccess,
    model_on_success: onSuccess,
    model_on_failure: onFailure,
    handoff_planned: planned,
    handoff_failure: failed,
    rework,
    compensation,
    total,
    per_done: rows.length ? total / rows.length : null,
    model_per_success: nSuccess ? (onSuccess + onFailure) / nSuccess : null,
  };
}

/** [平均每任务模型费, 成功任务的平均人工钱, 失败任务的平均人工钱] */
export function splitHuman(rows: Row[], p: Params): [number, number, number] {
  const c = rows.length ? (rows.reduce((sum, [, cost]) => sum + cost, 0) * p.discount) / rows.length : 0;
  const avg = (rs: Row[], fallback: number) =>
    rs.length ? rs.reduce((sum, [o]) => sum + humanCost(o, p).reduce((a, b) => a + b, 0), 0) / rs.length : fallback;
  return [c, avg(rows.filter(([o]) => SUCCESS.has(o)), 0), avg(rows.filter(([o]) => !SUCCESS.has(o)), p.handoff_cost)];
}

/** 办成一单的全成本随成功率 s 变化的直线（失败类型的比例不变） */
export function cpstCurve(rows: Row[], p: Params): (s: number) => number {
  const [c, hOk, hFail] = splitHuman(rows, p);
  return (s: number) => c + s * hOk + (1 - s) * hFail;
}

/** 便宜模型的成功率要到多少才和贵模型打平。0 = 怎样都更省；null = 到 100% 也追不上 */
export function breakeven(cheap: Row[], rich: Row[], p: Params): number | null {
  const target = cpst(rich, p).per_done;
  if (target === null || cheap.length === 0) return null;
  const [c, hOk, hFail] = splitHuman(cheap, p);
  if (c + hOk > target) return null;
  if (hFail <= hOk) return 0;
  return Math.max(0, (c + hFail - target) / (hFail - hOk));
}

export function roi(perDone: number | null, humanBaseline: number): number | null {
  if (!perDone) return null;
  return (humanBaseline - perDone) / perDone;
}
