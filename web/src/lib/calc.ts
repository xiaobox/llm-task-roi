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

/** 三个成功率，分母都是任务总数。unresolved：人工接手后仍没办成的单数（本场景假设为 0） */
export function rates(rows: Row[], unresolved = 0): { pass_rate: number | null; auto_rate: number | null; final_rate: number | null } {
  const n = rows.length;
  if (!n) return { pass_rate: null, auto_rate: null, final_rate: null };
  return {
    pass_rate: rows.filter(([o]) => SUCCESS.has(o)).length / n,
    auto_rate: rows.filter(([o]) => o === "resolved").length / n,
    final_rate: (n - unresolved) / n,
  };
}

/** 每成功完成一单的成本：钱照花，没办成的单不进分母。unresolved = 0 时等于 per_done */
export function perFinal(b: Breakdown, unresolved = 0): number | null {
  const done = b.n - unresolved;
  return done > 0 ? b.total / done : null;
}

/** 反事实：指定的“办错”单在写操作前被拦下、转给人工。模型费不变，返工和赔偿换成一次人工接手 */
export function intercept(rows: Row[], indices: number[]): Row[] {
  const picked = new Set(indices);
  return rows.map(([o, c], i): Row => (picked.has(i) && o === "wrong_action" ? ["correct_handoff", c] : [o, c]));
}


/**
 * 每成功完成一单随“办错一单的代价”（返工加赔偿合计 W）变化的直线：per_done(W) = a + b·W。
 * b 就是办错率（办错单数 ÷ 最终办成单数）；与纯人工 human 打平的代价是 (human − a) ÷ b，b 为 0 时没有打平点。
 */
export function errorCostLine(rows: Row[], p: Params): { a: number; b: number; breakeven: (human: number) => number | null } {
  const at = (w: number) => cpst(rows, { ...p, rework_cost: w, compensation: 0 }).per_done ?? 0;
  const a = at(0);
  const b = at(1) - a;
  return { a, b, breakeven: (human: number) => (b > 1e-12 ? (human - a) / b : null) };
}
