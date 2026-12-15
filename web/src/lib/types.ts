export type Outcome = "resolved" | "correct_handoff" | "unneeded_handoff" | "info_gap" | "wrong_action" | "not_done" | "aborted";
export type Row = [Outcome, number]; // [结果, 该任务的模型实付]

export interface Params {
  handoff_cost: number;
  rework_cost: number;
  compensation: number;
  discount: number;
  human_baseline: number;
}

export interface ParamMeta {
  value: number;
  label: string;
  unit: string;
  kind: "assumption" | "measured";
  basis: string;
  source?: { title: string; url: string };
}

export interface Breakdown {
  n: number;
  n_success: number;
  model_on_success: number;
  model_on_failure: number;
  handoff_planned: number;
  handoff_failure: number;
  rework: number;
  compensation: number;
  total: number;
  /** 办成一单的全成本：全部花费 ÷ 最终办成的任务数 */
  per_done: number | null;
  /** 模型费 ÷ Agent 成功数 */
  model_per_success: number | null;
}

export interface Tokens {
  miss: number;
  hit: number;
  out: number;
  reasoning: number;
}

export interface ModelSummary {
  run: string;
  model: string;
  name: string;
  tier: string;
  price: { input: number; output: number; cached: number | null };
  n: number;
  outcomes: Record<Outcome, number>;
  n_success: number;
  success_rate: number;
  success_ci: [number, number];
  tokens: Tokens;
  cache_hit_rate: number;
  calls: number;
  calls_per_task: number;
  latency_p50_ms: number;
  model_cost: { paid: number; list: number; miss: number; hit: number; output: number; retry: number; on_failure: number };
  ladder: { list_per_task: number; paid_per_task: number; paid_per_success: number | null; full_per_success: number | null; full_per_done: number | null };
  task_cost_p50: number;
  task_cost_max: number;
  breakdown: Breakdown;
  cpst_ci: [number, number] | null;
  roi: number | null;
  sim_cost: number;
  rows: Row[];
}

export interface GuardRule {
  id: string;
  name: string;
  text: string;
  policy: string;
}

/** 改单前规则校验在一个模型 50 单上的重放结果（推演），见 pipeline/guard.py */
export interface GuardRun {
  writes: number;
  blocks: number;
  fired: Record<string, number>;
  caught: { id: string; rule: string }[];
  semantic: { id: string; rule: string }[];
  missed: { id: string; kind: "args" | "incomplete" }[];
  false_block: { id: string; rule: string; outcome: Outcome }[];
  handoff_block: { id: string; rule: string; outcome: Outcome }[];
  per_done: number;
  /** 只查不改：要改单的都转人工（任务编号） */
  readonly: string[];
  readonly_per_done: number;
}

export interface Summary {
  generated_at: string;
  models: ModelSummary[];
  breakeven: { cheap: string; rich: string; required_success_rate: number | null; observed: number }[];
  guard: { rules: GuardRule[]; runs: Record<string, GuardRun> };
  gateway: { proxied: number; echoed: number; reconstructed: number; not_echoed: { trace_id: string; http_status: number; error: string }[] };
  handoff_overlap: { any: number; all: number; resolved_elsewhere: number };
  params: Record<keyof Params, ParamMeta>;
  outcome_labels: Record<Outcome, string>;
  success_outcomes: Outcome[];
  silent_failures: Outcome[];
  prices: { source: string; captured_at: string };
  references: { topic: string; items: { title: string; url: string }[] }[];
  experiment: {
    benchmark: { name: string; repo: string; commit: string; license: string };
    domain: string;
    language: string;
    run_date: string;
    simulator_model: string;
    commands: string[];
  };
}

export interface TaskSummary {
  id: string;
  outcome: Outcome;
  reward: number;
  db_match: boolean | null;
  termination: string;
  transferred: boolean;
  writes: string[];
  tool_errors: number;
  calls: number;
  tokens: Tokens;
  cost: number;
  cost_list: number;
  retry_cost: number;
  duration_s: number;
  purpose: string;
  expected: string[];
}

export interface CallDetail {
  seq: number;
  trace_id: string;
  response_id: string | null;
  ts: string;
  latency_ms: number;
  miss: number;
  hit: number;
  out: number;
  reasoning: number;
  cost: number;
  cost_miss: number;
  cost_hit: number;
  cost_out: number;
  after_tool_error: boolean;
}

export type Turn =
  | { role: "agent"; text: string; tools: { name: string; args: unknown; handoff: boolean }[]; seq: number | null }
  | { role: "user"; text: string }
  | { role: "tool"; name: string | null; text: string; truncated: boolean; error: boolean };

export interface TaskDetail extends TaskSummary {
  run: string;
  model: string;
  started_at: string;
  communicate_checks: unknown[];
  sim_cost: number;
  calls_detail: CallDetail[];
  transcript: Turn[];
}

export interface ReconRow {
  day: string;
  model: string;
  ledger_calls: number;
  ledger_ktokens: number;
  bill_ktokens: number | null;
  ledger_cny: number;
  bill_cny: number | null;
  diff_ktokens: number;
  diff_cny: number;
}

export interface Reconcile {
  bill: { source?: string; captured_at?: string; granularity?: string; note?: string; balance_before?: number; balance_after?: number };
  rows: ReconRow[];
  totals: { ledger_cny: number; bill_cny: number; ledger_ktokens: number; bill_ktokens: number };
  by_category: Record<string, { calls: number; failed_calls: number; ktokens: number; cny: number }>;
  orphans: Record<string, number>;
  orphan_cny: number;
  failed_calls: number;
  total_calls: number;
}

export interface MonthDay {
  day: number;
  weekday: number;
  model: string;
  volume: number;
  success_first: number;
  success_asof: number;
  success_final: number;
  silent_failures: number;
  reopen_by_offset: number[];
  model_cost: number;
  human_cost: number;
  cache_hit_rate: number;
  cpst_first: number;
  cpst_asof: number;
  cpst_final: number;
  model_cost_per_task: number;
  settled: boolean;
  incident: boolean;
}

export interface Month {
  seed: number;
  base_volume: number;
  attribution_window_days: number;
  switch: { day: number; from: string; to: string };
  incident: { days: number[]; hit_keep: number };
  days: MonthDay[];
}

/** 全局图用的精简调用表（pipeline/build.py 的 call_map） */
export type CallKind = "w" | "h" | "r" | "t" | "e"; // 改订单 / 转人工 / 查询 / 只回话 / 其他
export interface MapTask {
  id: string;
  o: Outcome;
  p: string; // 这一单客户要办的事
  x: string[]; // 标准答案里本该有的写操作；空 = 本不该改订单
  c: [number, number, CallKind][]; // [序号, 实付, 做了什么]
}
export interface CallMap {
  run: string;
  tasks: MapTask[];
}
