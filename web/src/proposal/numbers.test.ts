// 页面上手写的数（目录卡、每节结论句）必须和数据算出来的一致。数据重算后对不上，这里先报错
import { describe, expect, it } from "vitest";
import reconJson from "../../public/data/reconcile.json";
import summaryJson from "../../public/data/summary.json";
import { cpst, errorCostLine } from "../lib/calc";
import { cny, pct } from "../lib/format";
import type { Reconcile, Summary, TaskDetail } from "../lib/types";
import { guardedRows, readonlyRows } from "./Levers";
import { NODES } from "./Tech";
import { WEEK_PARTS } from "./Plan";
import { readOrder } from "./Ticket";
import task48 from "../../public/data/task/air-zh-v32/48.json";
import { paramsOf } from "./Method";
import { OUTLINE } from "./outline";

const s = summaryJson as unknown as Summary;
const recon = reconJson as unknown as Reconcile;
const p = paramsOf(s);
const sec = (id: string) => OUTLINE.find((x) => x.id === id)!;
const model = (run: string) => s.models.find((m) => m.run === run)!;
const v32 = model("air-zh-v32");
const glm = model("air-zh-glm53");
const money = (v: number) => cny(v, { digits: 2 });

describe("目录卡和结论句里的数", () => {
  it("03 全局：810 次调用、模型费占 0.4%、办错 17 单带来近九成", () => {
    const b = v32.breakdown;
    const fee = b.model_on_success + b.model_on_failure;
    const c = sec("map");
    expect(c.claim).toContain(`${v32.calls} 次调用`);
    expect(c.claim).toContain(pct(fee / b.total, 1));
    expect(c.kpi!.value).toBe(pct(fee / b.total, 1));
    expect(c.claim).toContain(`办错的 ${v32.outcomes.wrong_action} 单`);
    const share = (b.rework + b.compensation) / b.total;
    expect(share).toBeGreaterThan(0.85);
    expect(share).toBeLessThan(0.9);
  });

  it("02 一单：返工加赔偿 ¥70", () => {
    expect(sec("case").kpi!.value).toBe(cny(p.rework_cost + p.compensation, { digits: 0 }));
  });

  it("05 决策：降价 10% 省 ¥0.01；规则校验降到 ¥19.90；只查不改 ¥9.10；GLM-5.3 是 ¥8.17；代价过 ¥19.7 不如人工", () => {
    const base = cpst(v32.rows, p).per_done!;
    const disc = cpst(v32.rows, { ...p, discount: p.discount * 0.9 }).per_done!;
    const guard = cpst(guardedRows(v32, s.guard.runs["air-zh-v32"]), p).per_done!;
    const c = sec("levers");
    expect(c.claim).toContain(`每单只省 ${money(base - disc)}`);
    expect(c.claim).toContain(`从 ${money(base)} 降到 ${money(guard)}`);
    expect(c.claim).toContain(`换成 GLM-5.3，是 ${money(glm.breakdown.per_done!)}`);
    expect(guard).toBeCloseTo(s.guard.runs["air-zh-v32"].per_done, 3); // 前端与管线同一个数
    const ro = cpst(readonlyRows(v32, s.guard.runs["air-zh-v32"]), p).per_done!;
    expect(ro).toBeCloseTo(s.guard.runs["air-zh-v32"].readonly_per_done, 3); // 只查不改：前端与管线同一个数
    expect(c.claim).toContain(`转人工，是 ${money(ro)}`);
    // 目录关键数：办错代价超过多少，V3.2 自己改单就不如纯人工
    const be = errorCostLine(v32.rows, p).breakeven(p.human_baseline)!;
    expect(c.kpi!.value).toBe(`¥${be.toFixed(1)}`);
    expect(errorCostLine(v32.rows, p).a + errorCostLine(v32.rows, p).b * (p.rework_cost + p.compensation)).toBeCloseTo(base, 6);
    // 只查不改之后没有办错：直线是平的
    expect(errorCostLine(readonlyRows(v32, s.guard.runs["air-zh-v32"]), p).b).toBeCloseTo(0, 9);
  });

  it("07 追溯：3,101 次计费调用，账本与账单逐行一致", () => {
    const billed = recon.total_calls - recon.failed_calls;
    const c = sec("trace");
    expect(c.kpi!.value).toBe(billed.toLocaleString("en-US"));
    expect(c.claim).toContain(`${billed.toLocaleString("en-US")} 次计费调用`);
    expect(recon.totals.ledger_cny).toBeCloseTo(recon.totals.bill_cny, 6);
    for (const r of recon.rows) expect(r.diff_cny ?? 0).toBeCloseTo(0, 6);
    // 业务 Agent 的钱就是三个模型 150 单的模型费之和：每单成本的分子和账单是同一笔钱
    expect(recon.by_category.agent.cny).toBeCloseTo(s.models.reduce((a, m) => a + m.model_cost.paid, 0), 3);
    expect(recon.by_category.agent.calls - recon.by_category.agent.failed_calls).toBe(s.models.reduce((a, m) => a + m.calls, 0)); // 报错的调用平台不计费
    // 右表“钱去了哪”按计费调用计，四类之和等于左表的计费调用数
    expect(Object.values(recon.by_category).reduce((a, v) => a + v.calls - v.failed_calls, 0)).toBe(recon.rows.reduce((a, x) => a + x.ledger_calls, 0));
  });
});

it("06 技术方案：新增部件和改动的系统，数目与图一致；网关覆盖读自账本", () => {
  const c = sec("tech");
  const added = NODES.filter((n) => n.kind === "new");
  const changed = NODES.filter((n) => n.kind === "mod");
  expect(c.kpi!.value).toBe(String(added.length));
  expect(c.title).toContain(["零", "一", "二", "三", "四", "五", "六", "七", "八"][added.length] + "个部件");
  expect(c.kpi!.note).toContain(`现有 ${changed.length} 个系统`);
  expect(changed.map((n) => n.name)).toEqual(["客服 Agent 应用", "订单系统", "坐席工作台", "客诉与赔付"]);
  expect(s.gateway.proxied + s.gateway.reconstructed).toBeGreaterThan(3000);
  expect(s.gateway.echoed).toBe(s.gateway.proxied - s.gateway.not_echoed.length);
});

it("02 订单卡：从第 48 单的对话记录里读出要取消的订单，取消条件一条都不满足", () => {
  const o = readOrder(task48 as unknown as TaskDetail)!;
  expect(o.r.reservation_id).toBe("3RK2T9");
  expect(o.r.cabin).toBe("basic_economy");
  expect(o.r.insurance).toBe("no");
  expect(o.days).toBe(13);
  expect(o.r.flights.map((f) => f.flight_number)).toEqual(["HAT214", "HAT009"]);
  expect(Object.values(o.status)).toEqual(["available", "available"]);
  expect([o.paid, o.refunded]).toEqual([1960, 1960]);
});

it("09 每周点亮的部件就是 06 的全部新增部件，点亮的周次与 06 部件卡上写的完全一致", () => {
  const added = NODES.filter((n) => n.kind === "new").map((n) => n.id).sort();
  expect([...new Set(WEEK_PARTS.flat())].sort()).toEqual(added);
  const weeksIn = (s: string) => {
    const out = new Set<number>();
    for (const m of s.matchAll(/第 (\d)(?:–(\d))? 周/g)) for (let w = +m[1]; w <= +(m[2] ?? m[1]); w++) out.add(w);
    return [...out].sort();
  };
  for (const id of added) {
    const lit = WEEK_PARTS.flatMap((ids, w) => (ids.includes(id) ? [w + 1] : []));
    expect([id, lit]).toEqual([id, weeksIn(NODES.find((n) => n.id === id)!.week)]);
  }
});
