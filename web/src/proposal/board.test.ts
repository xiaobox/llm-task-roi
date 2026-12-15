import { describe, expect, it } from "vitest";
import monthJson from "../../public/data/month.json";
import summaryJson from "../../public/data/summary.json";
import { cny, wan } from "../lib/format";
import type { Month, Summary } from "../lib/types";
import { ALERT_RULES, alertsOf, boardStats, exposureOf, knownOffsets, partsOf, tilesOf } from "./board";

const month = monthJson as unknown as Month;
const human = (summaryJson as unknown as Summary).params.human_baseline.value;
const today = month.days.length;

describe("月流水的口径", () => {
  it("分母是当天单量：终值 × 单量 = 模型费 + 人工", () => {
    for (const d of month.days) expect(d.cpst_final * d.volume).toBeCloseTo(d.model_cost + d.human_cost, 0);
  });
  it("站在最后一天：第 d 天只知道偏移 0 … today − d 的回填，按此复现“截至今天”的办成数", () => {
    for (const d of month.days) {
      const k = knownOffsets(d, today);
      expect(d.success_first - d.reopen_by_offset.slice(0, k).reduce((a, b) => a + b, 0)).toBe(d.success_asof);
      expect(d.settled).toBe(d.day + month.attribution_window_days <= today);
    }
  });
  it("三段成本只用当时已知的数，加起来是“截至今天”", () => {
    for (const d of month.days) {
      const p = partsOf(d);
      expect(p.fee + p.known + p.later).toBeCloseTo(d.cpst_asof, 9);
      expect(p.known).toBeGreaterThan(0);
      expect(p.later).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("07 看板的读数", () => {
  const s = boardStats(month, human);
  it("正文三条读法：¥14.20 → ¥7.99，缓存事故多花 ¥932，每月少花 ¥21.5 万", () => {
    expect(cny(s.finalB, { digits: 2 })).toBe("¥14.20");
    expect(cny(s.cAfter, { digits: 2 })).toBe("¥7.99");
    expect(cny(s.extra, { digits: 0 })).toBe("¥932");
    expect(wan(s.monthlySaving)).toBe("¥21.5 万");
    expect(s.lastSettled).toBe(today - month.attribution_window_days);
  });
  it("磁贴只用已结算的终值", () => {
    const t = tilesOf(month, human);
    expect(t.range7[1]).toBe(s.lastSettled);
    expect(t.settledDays).toBe(s.lastSettled);
    const settled = month.days.filter((d) => d.settled);
    expect(t.net).toBeCloseTo(settled.reduce((a, d) => a + (human * d.volume - d.model_cost - d.human_cost), 0), -1);
  });
  it("隐性失败的出现时间只用已结算的天，总数与这些天的隐性失败相等", () => {
    const e = exposureOf(month);
    expect(e.total).toBe(month.days.filter((d) => d.settled).reduce((a, d) => a + d.silent_failures, 0));
    expect(e.cum[e.cum.length - 1]).toBeCloseTo(1, 9);
  });
  it("报警由规则算出：终值高于纯人工要等窗口过完才知道，缓存骤降当天就知道", () => {
    expect(ALERT_RULES).toHaveLength(6);
    const f = alertsOf(month, human);
    const cp = f.filter((x) => x.rule === "cpst");
    expect(cp.map((x) => x.span)).toEqual([[1 + month.attribution_window_days, month.switch.day - 1 + month.attribution_window_days]]);
    expect(f.filter((x) => x.rule === "hit").map((x) => x.at)).toEqual([month.incident.days[0]]);
    expect(f.every((x) => x.at <= today)).toBe(true);
  });
});
