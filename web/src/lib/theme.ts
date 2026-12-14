import type { Breakdown, Outcome } from "./types";

/** 模型颜色与线型跟着模型走（按 run），不跟排名走 */
export const MODEL_STYLE: Record<string, { color: string; dash: string; cssVar: string }> = {
  "air-zh-flash": { color: "#257de0", dash: "", cssVar: "var(--m-low)" },
  "air-zh-v32": { color: "#f47230", dash: "6 4", cssVar: "var(--m-mid)" },
  "air-zh-glm53": { color: "#00a383", dash: "2 3", cssVar: "var(--m-high)" },
};
export const modelStyle = (run: string) => MODEL_STYLE[run] ?? { color: "#6a7078", dash: "", cssVar: "#6a7078" };

export const OUTCOME_ORDER: Outcome[] = ["resolved", "correct_handoff", "info_gap", "unneeded_handoff", "not_done", "wrong_action", "aborted"];
// 灰 = Agent 做对了；红 = 失败，越深代价越大。相邻两色的区分度用 dataviz 的校验脚本验过（含色弱模拟）。
export const OUTCOME_COLOR: Record<Outcome, string> = {
  resolved: "#39424e",
  correct_handoff: "#8a94a1",
  info_gap: "#f8d6cd",
  unneeded_handoff: "#e58670",
  not_done: "#c5452f",
  wrong_action: "#84200f",
  aborted: "#d9dce0",
};
/** 色块上的文字用白还是墨 */
export const OUTCOME_ON_DARK: Record<Outcome, boolean> = {
  resolved: true, correct_handoff: false, info_gap: false, unneeded_handoff: false, not_done: true, wrong_action: true, aborted: false,
};

/** 办成一单的钱由哪几块组成。灰色是正常开销，红色是失败带来的。 */
export interface CostPart {
  key: string;
  label: string;
  color: string;
  value: (b: Breakdown) => number;
  failure: boolean;
}
export const COST_PARTS: CostPart[] = [
  { key: "model", label: "模型费", color: "#39424e", value: (b) => b.model_on_success + b.model_on_failure, failure: false },
  { key: "planned", label: "转人工（结果无误）", color: "#8a94a1", value: (b) => b.handoff_planned, failure: false },
  { key: "handoff", label: "没办成，人工接手", color: "#f3b9ab", value: (b) => b.handoff_failure, failure: true },
  { key: "rework", label: "办错返工", color: "#dc6a55", value: (b) => b.rework, failure: true },
  { key: "comp", label: "办错赔偿", color: "#8f2415", value: (b) => b.compensation, failure: true },
];
