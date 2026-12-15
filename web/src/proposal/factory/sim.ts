import type { CallMap, Outcome, Params } from "../../lib/types";
import type { Box, V3 } from "./iso";

/** 一批工单的时间表：50 单从“待处理”出发，进客服 Agent，出来后按结果分三路，最后落进各自的办结区。
 *  全场只有一个时钟 t（秒）；任何时刻的画面和读数都由 plan + t 算出，可以拖动、定格、直接跳到终点。
 *  传送带匀速；出 Agent 时两单至少隔 GAP 秒，所以同一条带上的两单永远不会叠在一起（有单测）。 */

export type Lane = "ok" | "human" | "wrong";
export type Part = "fee" | "handoff" | "rework" | "comp";
export const laneOf = (o: Outcome): Lane => (o === "resolved" ? "ok" : o === "wrong_action" ? "wrong" : "human");

// ---------- 布局（世界坐标，一个单位约等于一单方块的两倍半） ----------
export const LANE_Y: Record<Lane, number> = { ok: -4, human: 0, wrong: 4 };
export const BELT_Z = 0.16;
export const PALLET_Z = 0.22;
export const CUBE = 0.42;
const PITCH = 0.55;
export const X = {
  beltStart: 3.3,
  machineIn: 4.5,
  machineOut: 9.5,
  gate: 10.25, // 结果核对：从这里起按结果着色
  split: 11,
  laneStart: 12.6,
  human: 15.05, // 人工坐席正前方
  rework: 14.8,
  comp: 18,
  laneEnd: 20.6,
  bin: 21.05,
};
export const BAYS = 8;
export const BIN_COLS = 5; // 沿 y
export const BIN_ROWS = 4; // 沿 x
export const BIN_LAYERS = 2; // 摞两层：一个办结区最多 40 单（三个模型里最多的一路是 35）

/** 不动的东西。动画里的方块不许穿过其中任何一个（有单测） */
export const TRAY: Box = { x: 0, y: -2.75, z: 0, w: 2.95, d: 5.6, h: PALLET_Z };
export const MACHINE: Box = { x: X.machineIn, y: -1.3, z: 0, w: X.machineOut - X.machineIn, d: 2.6, h: 1.7 };
export const API: Box = { x: 4.4, y: -9.4, z: 0, w: 3.0, d: 1.9, h: 2.2 };
export const binBox = (lane: Lane): Box => ({ x: X.bin, y: LANE_Y[lane] - 1.45, z: 0, w: 0.35 + BIN_ROWS * PITCH, d: 2.9, h: PALLET_Z });
export const beltBox = (x0: number, x1: number, y: number): Box => ({ x: x0, y: y - 0.36, z: 0, w: x1 - x0, d: 0.72, h: BELT_Z });
export const LANE_BELT_END = 20.95;

export interface Fixture {
  key: string;
  box: Box;
  skin: string;
}
export const FIXTURES: Fixture[] = [
  { key: "tray", box: TRAY, skin: "pallet" },
  // 主传送带在 Agent 里断开：进、出各一段，和机身不相交，遮挡顺序才排得出来
  { key: "belt-in", box: beltBox(3.0, X.machineIn, 0), skin: "belt" },
  { key: "belt-out", box: beltBox(X.machineOut, X.split - 0.2, 0), skin: "belt" },
  ...(["ok", "human", "wrong"] as Lane[]).flatMap((l) => [
    { key: `belt-${l}`, box: beltBox(X.laneStart, LANE_BELT_END, LANE_Y[l]), skin: "belt" },
    { key: `bin-${l}`, box: binBox(l), skin: "pallet" },
  ]),
  { key: "api", box: API, skin: "white" },
  { key: "api-cap", box: { x: API.x + 0.5, y: API.y + 0.4, z: API.h, w: API.w - 1, d: API.d - 0.8, h: 0.35 }, skin: "fee" },
  // 结果核对：一道门，单子从门下穿过
  { key: "gate-a", box: { x: X.gate - 0.15, y: -0.78, z: 0, w: 0.3, d: 0.26, h: 1.05 }, skin: "gate" },
  { key: "gate-b", box: { x: X.gate - 0.15, y: 0.52, z: 0, w: 0.3, d: 0.26, h: 1.05 }, skin: "gate" },
  { key: "gate-top", box: { x: X.gate - 0.15, y: -0.78, z: 1.05, w: 0.3, d: 1.56, h: 0.24 }, skin: "gate" },
  // 人工坐席：两张桌子、两个人
  { key: "desk1", box: { x: 13.9, y: -1.7, z: 0, w: 1.0, d: 0.7, h: 0.5 }, skin: "desk" },
  { key: "desk2", box: { x: 15.2, y: -1.7, z: 0, w: 1.0, d: 0.7, h: 0.5 }, skin: "desk" },
  { key: "person1", box: { x: 14.25, y: -2.45, z: 0, w: 0.34, d: 0.34, h: 0.75 }, skin: "person" },
  { key: "person2", box: { x: 15.55, y: -2.45, z: 0, w: 0.34, d: 0.34, h: 0.75 }, skin: "person" },
  // 返工：一张工作台，台后站着返工的人，面朝传送带
  { key: "rework", box: { x: 13.7, y: 2.45, z: 0, w: 2.2, d: 0.8, h: 0.72 }, skin: "bench" },
  { key: "person-rework", box: { x: 14.63, y: 1.8, z: 0, w: 0.34, d: 0.34, h: 1.05 }, skin: "personRework" },
  // 赔偿：柜台，台面上摞着赔出去的钱
  { key: "comp", box: { x: 17.0, y: 2.35, z: 0, w: 2.0, d: 0.95, h: 0.72 }, skin: "white" },
  { key: "machine", box: MACHINE, skin: "machine" },
];

// ---------- 节奏（秒） ----------
const V = 3.2; // 传送带速度（单位/秒）
const GAP = 0.28; // 出 Agent 时相邻两单的最小间隔：拐上斜带时前一单横向变慢，间隔要够后一单不追上（有单测）
const ARRIVE = 0.26; // 相邻两单出发的间隔
const CALL_DT = 0.1; // 每次模型调用在 Agent 里占的时间
export const PULSE = 0.45; // 一次调用沿电缆从模型 API 走到 Agent 的时间
const START = 0.5;
const HOP_IN = 0.5;
export const HOP_H = 0.9; // 跳的高度：比方块高，越过别的单

export interface Key {
  t: number;
  p: V3;
  hop?: boolean; // 到这一点的这一段是跳过去的
}
export interface OrderPlan {
  id: string;
  idx: number;
  o: Outcome;
  lane: Lane;
  calls: number;
  keys: Key[];
  tStart: number; // 离开待处理区
  tIn: number; // 进入 Agent
  tOut: number; // 离开 Agent
  tCheck: number; // 穿过结果核对门，之后按结果着色
  tDone: number; // 落进办结区
  bay: number;
  inSlot: number; // 待处理区的格位
  slot: number; // 本路办结区的格位
}
export interface CallEv {
  t: number; // 调用完成、计费的时刻
  oid: string;
  bay: number;
  cost: number;
  kind: string;
  bad: boolean; // 办错的单里的改单调用
}
export interface MoneyEv {
  t: number;
  part: Part;
  amount: number;
  oid: string;
}
export interface Plan {
  orders: OrderPlan[];
  calls: CallEv[]; // 按 t 排序
  money: MoneyEv[]; // 按 t 排序
  T: number;
}

/** 待处理区的第 k 个格位：10 列（沿 y）× 5 行（沿 x） */
export function slotPos(k: number): V3 {
  const col = k % 10;
  const row = Math.floor(k / 10);
  return [TRAY.x + 0.3 + row * PITCH, TRAY.y + 0.3 + col * PITCH, PALLET_Z];
}
/** 先取离传送带最近的一排，同一排从中间往两边取 */
const PICK = Array.from({ length: 50 }, (_, k) => k).sort((a, b) => {
  const ra = Math.floor(a / 10);
  const rb = Math.floor(b / 10);
  if (ra !== rb) return rb - ra;
  return Math.abs((a % 10) - 4.5) - Math.abs((b % 10) - 4.5) || (a % 10) - (b % 10);
});

/** 某一路办结区的第 k 个格位：先铺满底层再摞第二层；每层先填最里面一排，同一排从中间往两边填 */
const COL_ORDER = [2, 1, 3, 0, 4];
export function binPos(lane: Lane, k: number): V3 {
  const per = BIN_COLS * BIN_ROWS;
  const layer = Math.floor(k / per);
  const r = k % per;
  const row = BIN_ROWS - 1 - Math.floor(r / BIN_COLS);
  const col = COL_ORDER[r % BIN_COLS];
  const b = binBox(lane);
  return [b.x + 0.35 + row * PITCH, b.y + 0.35 + col * PITCH, PALLET_Z + layer * (CUBE + 0.02)];
}

const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function buildPlan(map: CallMap, p: Params): Plan {
  const calls: CallEv[] = [];
  const money: MoneyEv[] = [];
  const bayFree = new Array(BAYS).fill(0);

  // 第一段：从待处理区跳上传送带，进 Agent，调用模型
  const pre = map.tasks.map((task, i) => {
    const lane = laneOf(task.o);
    const keys: Key[] = [];
    const t0 = START + i * ARRIVE;
    const inSlot = PICK[i];
    keys.push({ t: t0, p: slotPos(inSlot) });
    const onBelt: V3 = [X.beltStart, 0, BELT_Z];
    keys.push({ t: t0 + HOP_IN, p: onBelt, hop: true });
    const door: V3 = [X.machineIn - CUBE / 2, 0, BELT_Z];
    const tIn = t0 + HOP_IN + dist(onBelt, door) / V;
    keys.push({ t: tIn, p: door });
    let bay = bayFree.findIndex((f) => f <= tIn);
    if (bay < 0) bay = bayFree.indexOf(Math.min(...bayFree));
    const ready = tIn + 0.15 + task.c.length * CALL_DT;
    bayFree[bay] = ready;
    task.c.forEach(([, cost, kind], k) => {
      const t = tIn + 0.1 + (k + 1) * CALL_DT;
      calls.push({ t, oid: task.id, bay, cost: cost * p.discount, kind, bad: kind === "w" && task.o === "wrong_action" });
      money.push({ t, part: "fee", amount: cost * p.discount, oid: task.id });
    });
    return { task, i, lane, keys, t0, tIn, ready, bay, inSlot };
  });

  // 出 Agent：按办完的先后排队，相邻两单至少隔 GAP
  const exitOrder = [...pre].sort((a, b) => a.ready - b.ready);
  let last = -Infinity;
  const tOutOf = new Map<number, number>();
  for (const e of exitOrder) {
    last = Math.max(e.ready, last + GAP);
    tOutOf.set(e.i, last);
  }

  // 第二段：出门、过核对门、分路、过各个花钱的环节、跳进办结区
  const binCount: Record<Lane, number> = { ok: 0, human: 0, wrong: 0 };
  const orders: OrderPlan[] = [];
  const byExit = [...pre].sort((a, b) => tOutOf.get(a.i)! - tOutOf.get(b.i)!);
  for (const e of byExit) {
    const { task, lane, keys } = e;
    const ly = LANE_Y[lane];
    const tOut = tOutOf.get(e.i)!;
    const slide = (q: V3) => {
      const prev = keys[keys.length - 1];
      const t = prev.t + dist(prev.p, q) / V;
      keys.push({ t, p: q });
      return t;
    };
    keys.push({ t: tOut, p: [X.machineOut + CUBE / 2, 0, BELT_Z] });
    const tCheck = slide([X.gate, 0, BELT_Z]);
    slide([X.split, 0, BELT_Z]);
    const tLane = slide([X.laneStart, ly, BELT_Z]);
    const at = (x: number) => tLane + (x - X.laneStart) / V;
    if (lane === "human") money.push({ t: at(X.human), part: "handoff", amount: p.handoff_cost, oid: task.id });
    if (lane === "wrong") {
      money.push({ t: at(X.rework), part: "rework", amount: p.rework_cost, oid: task.id });
      money.push({ t: at(X.comp), part: "comp", amount: p.compensation, oid: task.id });
    }
    const end = slide([X.laneEnd, ly, BELT_Z]);
    const slot = binCount[lane]++;
    const target = binPos(lane, slot);
    const tDone = end + 0.3 + dist(keys[keys.length - 1].p, target) * 0.07;
    keys.push({ t: tDone, p: target, hop: true });
    orders.push({ id: task.id, idx: e.i, o: task.o, lane, calls: task.c.length, keys, tStart: e.t0, tIn: e.tIn, tOut, tCheck, tDone, bay: e.bay, inSlot: e.inSlot, slot });
  }
  orders.sort((a, b) => a.idx - b.idx);

  calls.sort((a, b) => a.t - b.t);
  money.sort((a, b) => a.t - b.t);
  const T = Math.max(...orders.map((o) => o.tDone)) + 0.4;
  return { orders, calls, money, T };
}

const smooth = (u: number) => u * u * (3 - 2 * u);

/** 一单在 t 时刻的位置；在 Agent 里返回 null（被机身挡住） */
export function posAt(o: OrderPlan, t: number): V3 | null {
  if (t >= o.tIn && t < o.tOut) return null;
  const k = o.keys;
  if (t <= k[0].t) return k[0].p;
  for (let j = 1; j < k.length; j++) {
    if (t <= k[j].t) {
      const a = k[j - 1];
      const b = k[j];
      const u0 = b.t === a.t ? 1 : (t - a.t) / (b.t - a.t);
      if (!b.hop) return [a.p[0] + (b.p[0] - a.p[0]) * u0, a.p[1] + (b.p[1] - a.p[1]) * u0, a.p[2] + (b.p[2] - a.p[2]) * u0];
      // 跳：先抬起来再平移，落下时同样先停住水平方向
      const u = smooth(u0);
      const lift = HOP_H * Math.sqrt(Math.sin(Math.PI * u0));
      return [a.p[0] + (b.p[0] - a.p[0]) * u, a.p[1] + (b.p[1] - a.p[1]) * u, a.p[2] + (b.p[2] - a.p[2]) * u + lift];
    }
  }
  return k[k.length - 1].p;
}

/** 有序数组里 t 以前（含）的个数 */
export function countUpTo<T extends { t: number }>(arr: T[], t: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface Meters {
  fee: number;
  handoff: number;
  rework: number;
  comp: number;
  total: number;
  calls: number;
  started: number;
  done: number;
  lane: Record<Lane, number>; // 已过核对门、分到各路的单数
}

/** t 时刻四项成本的累计。money 已按时间排好，累加前缀即可 */
export function meters(plan: Plan, t: number): Meters {
  const m: Meters = { fee: 0, handoff: 0, rework: 0, comp: 0, total: 0, calls: 0, started: 0, done: 0, lane: { ok: 0, human: 0, wrong: 0 } };
  const n = countUpTo(plan.money, t);
  for (let i = 0; i < n; i++) m[plan.money[i].part] += plan.money[i].amount;
  m.total = m.fee + m.handoff + m.rework + m.comp;
  m.calls = countUpTo(plan.calls, t);
  for (const o of plan.orders) {
    if (t >= o.tStart) m.started += 1;
    if (t >= o.tDone) m.done += 1;
    if (t >= o.tCheck) m.lane[o.lane] += 1;
  }
  return m;
}
