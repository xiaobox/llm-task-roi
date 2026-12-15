import { describe, expect, it } from "vitest";
import vectors from "../../../tests/vectors/metrics.json";
import { breakeven, cpst, cpstCurve, intercept, perFinal, rates, roi } from "./calc";
import type { Params, Row } from "./types";

describe("与 Python 管线共用的测试向量", () => {
  for (const c of vectors.cases) {
    it(c.name, () => {
      const got = cpst(c.rows as Row[], c.params as Params) as unknown as Record<string, number | null>;
      for (const [key, want] of Object.entries(c.expect)) {
        if (want === null) expect(got[key]).toBeNull();
        else expect(got[key]).toBeCloseTo(want as number, 6);
      }
    });
  }
  for (const c of vectors.rates) {
    it(c.name, () => {
      const got = rates(c.rows as Row[], c.unresolved) as Record<string, number | null>;
      for (const [key, want] of Object.entries(c.expect)) expect(got[key]).toBeCloseTo(want as number, 9);
    });
  }
  for (const c of vectors.per_final) {
    it(c.name, () => {
      const got = perFinal(cpst(c.rows as Row[], c.params as Params), c.unresolved);
      if (c.expect === null) expect(got).toBeNull();
      else expect(got).toBeCloseTo(c.expect, 9);
    });
  }
  for (const c of vectors.intercept) {
    it(c.name, () => {
      const got = cpst(intercept(c.rows as Row[], c.indices), c.params as Params) as unknown as Record<string, number>;
      for (const [key, want] of Object.entries(c.expect)) expect(got[key]).toBeCloseTo(want as number, 6);
    });
  }
  for (const c of vectors.breakeven) {
    it(c.name, () => {
      const got = breakeven(c.cheap as Row[], c.rich as Row[], c.params as Params);
      if (c.expect === null) expect(got).toBeNull();
      else expect(got).toBeCloseTo(c.expect, 4);
    });
  }
});

describe("曲线与点估计一致", () => {
  it("在实测成功率处，直线上的值等于办成一单的全成本", () => {
    const p: Params = { handoff_cost: 8, rework_cost: 20, compensation: 50, discount: 1, human_baseline: 8 };
    const rows: Row[] = [["resolved", 0.1], ["resolved", 0.2], ["correct_handoff", 0.1], ["wrong_action", 0.3], ["not_done", 0.2]];
    expect(cpstCurve(rows, p)(3 / 5)).toBeCloseTo(cpst(rows, p).per_done!, 9);
  });
  it("参数极端时仍有定义", () => {
    const zero: Params = { handoff_cost: 0, rework_cost: 0, compensation: 0, discount: 0, human_baseline: 0 };
    const rows: Row[] = [["resolved", 0.1], ["not_done", 0.2]];
    expect(cpst(rows, zero).per_done).toBe(0);
    expect(cpst([], zero).per_done).toBeNull();
    expect(roi(0, 0)).toBeNull();
    expect(breakeven(rows, rows, zero)).toBe(0);
    expect(Number.isFinite(cpstCurve(rows, zero)(0))).toBe(true);
  });
});
