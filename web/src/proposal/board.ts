/**
 * 07 看板的全部计算。看板“站在最后一天收盘时”：已结算（过了归因窗口）的天用终值，
 * 没结算的天只用当时已经知道的数（截至今天），不用之后才会知道的终值、人工成本和隐性失败总数。
 * 汇总一律按单量加权（等于这些天的总花费 ÷ 总单数），正文、磁贴和测试共用这里的函数。
 */
import type { Month, MonthDay } from "../lib/types";

export const avg = (ds: MonthDay[], f: (d: MonthDay) => number) => {
  const vol = ds.reduce((a, d) => a + d.volume, 0);
  return vol ? ds.reduce((a, d) => a + f(d) * d.volume, 0) / vol : 0;
};

/** 站在第 today 天收盘时，第 d 天已经知道的回填位数：偏移 0 … today − d */
export const knownOffsets = (d: MonthDay, today: number) => Math.min(d.reopen_by_offset.length, today - d.day + 1);

/** 每成功完成一单的三段（元/单），全部是当时已知的数：模型费、当天就知道的人工（转人工）、事后冒出来的（返工、赔偿、再次来访） */
export function partsOf(d: MonthDay) {
  const fee = d.model_cost / d.volume;
  const known = d.cpst_first - fee;
  const later = d.cpst_asof - d.cpst_first;
  return { fee, known, later, total: d.cpst_asof };
}

/** 正文三条读法用到的数 */
export function boardStats(month: Month, human: number) {
  const days = month.days;
  const settled = days.filter((d) => d.settled);
  const before = settled.filter((d) => d.day < month.switch.day);
  const after = settled.filter((d) => d.day >= month.switch.day && !d.incident);
  const inc = days.filter((d) => d.incident);
  const ref = days.filter((d) => d.model === inc[0]?.model && !d.incident && d.settled);
  const feeRef = avg(ref, (d) => d.model_cost_per_task);
  const volA = after.reduce((a, d) => a + d.volume, 0) / Math.max(1, after.length);
  const finalB = avg(before, (d) => d.cpst_final);
  const cAfter = avg(after, (d) => d.cpst_final);
  return {
    today: days.length,
    lastSettled: Math.max(...settled.map((d) => d.day)),
    firstB: avg(before, (d) => d.cpst_first),
    finalB,
    cAfter,
    feeB: avg(before, (d) => d.model_cost_per_task),
    feeA: avg(after, (d) => d.model_cost_per_task),
    hitRef: avg(ref, (d) => d.cache_hit_rate),
    hitInc: avg(inc, (d) => d.cache_hit_rate),
    feeRef,
    feeInc: avg(inc, (d) => d.model_cost_per_task),
    extra: inc.reduce((a, d) => a + (d.model_cost_per_task - feeRef) * d.volume, 0),
    cRef: avg(ref, (d) => d.cpst_final),
    cInc: avg(inc, (d) => d.cpst_final),
    incDays: inc.map((d) => d.day),
    volA,
    monthlySaving: (finalB - cAfter) * volA * 30,
    roiB: human / finalB - 1,
    roiA: human / cAfter - 1,
  };
}

/** 看板顶上四块磁贴：都站在最后一天收盘时 */
export function tilesOf(month: Month, human: number) {
  const days = month.days;
  const today = days[days.length - 1];
  const settled = days.filter((d) => d.settled);
  const last7 = settled.slice(-7);
  const prev7 = settled.slice(-14, -7);
  // 已结算的天：比纯人工净省多少（负数是多花）
  const net = settled.reduce((a, d) => a + (human - d.cpst_final) * d.volume, 0);
  const afterSwitch = settled.filter((d) => d.day >= month.switch.day);
  const netAfterPerDay = afterSwitch.length ? afterSwitch.reduce((a, d) => a + (human - d.cpst_final) * d.volume, 0) / afterSwitch.length : 0;
  return {
    today,
    final7: avg(last7, (d) => d.cpst_final),
    final7Prev: avg(prev7, (d) => d.cpst_final),
    range7: [last7[0]?.day, last7[last7.length - 1]?.day] as [number, number],
    net,
    settledDays: settled.length,
    netAfterPerDay,
  };
}

/** 隐性失败在会话后第几天冒出来：只用已结算的天（窗口已满，计数完整） */
export function exposureOf(month: Month) {
  const settled = month.days.filter((d) => d.settled);
  const L = month.attribution_window_days + 1;
  const counts = Array.from({ length: L }, (_, k) => settled.reduce((a, d) => a + (d.reopen_by_offset[k] ?? 0), 0));
  const total = counts.reduce((a, b) => a + b, 0);
  let acc = 0;
  const cum = counts.map((c) => (acc += c) / total);
  return { counts, cum, total, half: cum.findIndex((c) => c >= 0.5), days: settled.length };
}

/* ---------- 报警：规则套在数据上算出来，触发日是当时能知道的那一天 ---------- */

export interface AlertRule {
  id: string;
  name: string;
  why: string;
  when: string;
  first: string;
  covered: boolean; // 这份模拟数据能不能算这一条
}

export const ALERT_RULES: AlertRule[] = [
  { id: "cpst", name: "每成功完成一单（终值）及 ROI", why: "客户问的那个数，按周看趋势", when: "连续两周上升，或高于纯人工", first: "拆成模型费和失败代价，看哪一头在涨", covered: true },
  { id: "gap", name: "初报与终值的差", why: "隐性失败有多少；差越大，当天的报表越不可信", when: "比上月同期扩大一半以上", first: "按失败类型和业务类型下钻到具体会话", covered: false },
  { id: "hit", name: "缓存命中率", why: "模型费最大的杠杆，会被一次发布悄悄打掉", when: "日环比下降超过 10 个百分点", first: "最近一次系统提示、工具定义的发布记录", covered: true },
  { id: "calls", name: "每单调用次数、每单输入量", why: "Agent 在绕圈子，或上下文在膨胀", when: "高于基线 30%", first: "调用次数最多的那几单的对话", covered: false },
  { id: "handoff", name: "转人工率（该转的和不该转的分开）", why: "不该转的那部分是纯浪费", when: "不该转的占比上升", first: "抽检结论，业务规则是否有变", covered: false },
  { id: "recon", name: "账本与账单的差额", why: "分子是否可信", when: "日差额超过 1%", first: "未归因的调用、价目表版本", covered: false },
];

export interface FeedItem {
  at: number; // 第几天知道的
  kind: "alert" | "release";
  rule?: string;
  title: string;
  detail: string;
  first?: string;
  span?: [number, number]; // 同一条规则连续触发的天
}

export function alertsOf(month: Month, human: number): FeedItem[] {
  const days = month.days;
  const today = days.length;
  const win = month.attribution_window_days;
  const out: FeedItem[] = [];
  const rule = (id: string) => ALERT_RULES.find((r) => r.id === id)!;

  // 终值高于纯人工：第 d 天的终值要到第 d + 窗口天才知道；连续触发的合成一条
  const over = days.filter((d) => d.day + win <= today && d.cpst_final > human);
  for (let i = 0; i < over.length; ) {
    let j = i;
    while (j + 1 < over.length && over[j + 1].day === over[j].day + 1) j++;
    const a = over[i];
    const b = over[j];
    const worst = over.slice(i, j + 1).reduce((m, d) => Math.max(m, d.cpst_final), 0);
    out.push({
      at: a.day + win,
      kind: "alert",
      rule: "cpst",
      title: `终值高于纯人工 ¥${human}`,
      detail: a === b ? `第 ${a.day} 天的终值 ¥${a.cpst_final.toFixed(2)}` : `第 ${a.day}–${b.day} 天的终值都高于纯人工，最高 ¥${worst.toFixed(2)}；第 ${a.day + win}–${b.day + win} 天每天触发`,
      first: rule("cpst").first,
      span: [a.day + win, b.day + win],
    });
    i = j + 1;
  }
  // 缓存命中率日环比下降超过 10 个百分点：当天就知道
  for (let i = 1; i < days.length; i++) {
    const drop = days[i - 1].cache_hit_rate - days[i].cache_hit_rate;
    if (drop > 0.1)
      out.push({
        at: days[i].day,
        kind: "alert",
        rule: "hit",
        title: "缓存命中率骤降",
        detail: `${Math.round(days[i - 1].cache_hit_rate * 100)}% → ${Math.round(days[i].cache_hit_rate * 100)}%，每单模型费 ¥${days[i - 1].model_cost_per_task.toFixed(3)} → ¥${days[i].model_cost_per_task.toFixed(3)}`,
        first: rule("hit").first,
      });
  }
  // 发布记录：换模型
  out.push({ at: month.switch.day, kind: "release", title: "发布：换模型", detail: `${month.switch.from.split("/").pop()} → ${month.switch.to.split("/").pop()}，版本号记进每一次调用` });
  return out.sort((a, b) => b.at - a.at || (a.kind === "release" ? 1 : -1));
}
