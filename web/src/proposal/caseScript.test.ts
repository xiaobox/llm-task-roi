import { describe, expect, it } from "vitest";
import caseJson from "../../public/data/task/air-zh-v32/48.json";
import summaryJson from "../../public/data/summary.json";
import type { Summary, TaskDetail } from "../lib/types";
import { CASE_ID, CASE_REFUND, CASE_RUN, MOMENTS } from "./caseScript";

const d = caseJson as unknown as TaskDetail;
const summary = summaryJson as unknown as Summary;

describe("第 02 节：第 48 单的原话", () => {
  it("数据文件就是页面说的那一单", () => {
    expect([d.run, d.id]).toEqual([CASE_RUN, CASE_ID]);
  });

  it("每一句都是原话的子串，角色对得上，标出来的字都在原话里", () => {
    for (const m of MOMENTS)
      for (const line of m.lines) {
        const turn = d.transcript[line.turn];
        expect(turn.role).toBe(line.who === "客户" ? "user" : "agent");
        for (const part of line.parts) expect(turn.text).toContain(part);
        for (const k of [...(line.marks ?? []), ...(line.hot ?? [])]) expect(line.parts.some((x) => x.includes(k))).toBe(true);
      }
  });

  it("这一单被判为办错，唯一的写操作是第 36 轮的取消；页面上标的写操作就在这一轮", () => {
    expect(d.outcome).toBe("wrong_action");
    expect(d.writes).toEqual(["cancel_reservation"]);
    const turn = d.transcript[36];
    expect(turn.role === "agent" && turn.tools.map((t) => t.name)).toEqual(["cancel_reservation"]);
    const marked = MOMENTS.flatMap((m) => m.lines).filter((l) => l.action);
    expect(marked.map((l) => l.turn)).toEqual([36]);
  });

  it("四个时刻按调用先后排，最后一刻覆盖全部调用；退款金额取自原话", () => {
    const until = MOMENTS.map((m) => m.untilSeq);
    expect([...until].sort((a, b) => a - b)).toEqual(until);
    expect(d.calls_detail.every((c) => c.seq <= until[until.length - 1])).toBe(true);
    expect(d.transcript[38].text).toContain(`${CASE_REFUND.toLocaleString("en-US")} CNY`);
  });

  it("页眉里的数和数据一致：取消那次 ¥0.0065、这一单 ¥0.139、拦下后整批 ¥25.90", () => {
    const cancel = d.calls_detail.find((c) => c.seq === (d.transcript[36].role === "agent" ? d.transcript[36].seq : -1))!;
    expect(cancel.cost.toFixed(4)).toBe("0.0065");
    expect(d.cost.toFixed(3)).toBe("0.139");
    const m = summary.models.find((x) => x.run === CASE_RUN)!;
    const p = summary.params;
    const after = (m.breakdown.total - p.rework_cost.value - p.compensation.value + p.handoff_cost.value) / m.n;
    expect(after.toFixed(2)).toBe("25.90");
    expect(m.breakdown.per_done!.toFixed(2)).toBe("27.10");
  });
});
