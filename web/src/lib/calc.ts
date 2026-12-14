// 与 pipeline/metrics.py 同一套口径。两边共用 tests/vectors/metrics.json 校验。
import type { Breakdown, Outcome, Params, Row } from "./types";

export const SUCCESS: ReadonlySet<Outcome> = new Set<Outcome>(["resolved", "correct_handoff"]);

/** 一个任务结束后还要付的人工钱：[接手, 返工, 赔偿] */
export function humanCost(outcome: Outcome, p: Params): [number, number, number] {
  if (outcome === "resolved") return [0, 0, 0];
  if (outcome === "wrong_action") return [0, p.rework_cost, p.compensation];
  return [p.handoff_cost, 0, 0];
}

export function cpst(rows: Row[], p: Params): Breakdown {
  let nSuccess = 0, onSuccess = 0, onFailure = 0, handoff = 0, rework = 0, compensation = 0;
  for (const [outcome, cost] of rows) {
    if (SUCCESS.has(outcome)) {
      nSuccess += 1;
      onSuccess += cost * p.discount;
    } else {
      onFailure += cost * p.discount;
    }
    const [h, r, c] = humanCost(outcome, p);
    handoff += h;
    rework += r;
    compensation += c;
  }
  const total = onSuccess + onFailure + handoff + rework + compensation;
  return {
    n: rows.length,
    n_success: nSuccess,
    model_on_success: onSuccess,
    model_on_failure: onFailure,
    handoff,
    rework,
    compensation,
    total,
    per_success: nSuccess ? total / nSuccess : null,
    per_task: rows.length ? total / rows.length : 0,
  };
}

/** 便宜模型的成功率要到多少，CPST 才和贵模型打平；追不上返回 null */
export function breakeven(cheap: Row[], rich: Row[], p: Params): number | null {
  const target = cpst(rich, p).per_success;
  if (target === null || cheap.length === 0) return null;
  const c = (cheap.reduce((s, [, cost]) => s + cost, 0) * p.discount) / cheap.length;
  const avgHuman = (rows: Row[], fallback: number) =>
    rows.length ? rows.reduce((s, [o]) => s + humanCost(o, p).reduce((a, b) => a + b, 0), 0) / rows.length : fallback;
  const hOk = avgHuman(cheap.filter(([o]) => SUCCESS.has(o)), 0);
  const hFail = avgHuman(cheap.filter(([o]) => !SUCCESS.has(o)), p.handoff_cost);
  const denom = target + hFail - hOk;
  if (denom <= 0) return null;
  const s = (c + hFail) / denom;
  return s > 0 && s <= 1 ? s : null;
}

/** 把一个模型的单任务成本写成成功率 s 的函数，用来画曲线 */
export function cpstCurve(rows: Row[], p: Params): (s: number) => number {
  const c = rows.length ? (rows.reduce((sum, [, cost]) => sum + cost, 0) * p.discount) / rows.length : 0;
  const avgHuman = (rs: Row[], fallback: number) =>
    rs.length ? rs.reduce((sum, [o]) => sum + humanCost(o, p).reduce((a, b) => a + b, 0), 0) / rs.length : fallback;
  const hOk = avgHuman(rows.filter(([o]) => SUCCESS.has(o)), 0);
  const hFail = avgHuman(rows.filter(([o]) => !SUCCESS.has(o)), p.handoff_cost);
  return (s: number) => (c + s * hOk + (1 - s) * hFail) / s;
}

export function roi(perSuccess: number | null, humanBaseline: number): number | null {
  if (!perSuccess) return null;
  return (humanBaseline - perSuccess) / perSuccess;
}
