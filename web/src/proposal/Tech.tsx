import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useReducedMotion } from "motion/react";
import type { Summary } from "../lib/types";
import { useWidth } from "../lib/useWidth";
import { Scope, SecHead, Tag } from "./ui";
import { int } from "../lib/format";
import { ALERT_RULES } from "./board";

/* ---------- 部件 ---------- */

type Kind = "has" | "mod" | "new" | "plat";
const KIND: Record<Kind, string> = { has: "贵司已有", mod: "贵司已有，要改一点", new: "方案新增", plat: "模型平台" };

interface NodeDef {
  id: string;
  name: string;
  sub: string;
  kind: Kind;
  at: [number, number]; // 宽版布局里的左上角
  who: string; // 谁负责
  does: ReactNode; // 做什么
  change: string; // 改动量
  week: string;
  see?: string; // 本页哪一节有实测
}

const NW = 180;
const NH = 66;
const COL = [24, 244, 464, 684, 900];
const ROW = [50, 176, 318, 446];

export const NODES: NodeDef[] = [
  { id: "cust", name: "客户", sub: "App · 小程序 · 热线转写", kind: "has", at: [COL[0], ROW[0]], who: "—", does: "提出退票、改签、行李、乘客信息、补偿等请求。", change: "不改", week: "—" },
  {
    id: "agent",
    name: "客服 Agent 应用",
    sub: "改：模型地址、请求头",
    kind: "mod",
    at: [COL[1], ROW[0]],
    who: "客服 Agent 应用团队",
    does: "模型地址从平台改成记账网关；每次调用带上工单号和版本号两个请求头；改单类工具先过改单前校验。",
    change: "配置 1 处、请求头 2 个、写工具接校验 1 处",
    week: "第 1 周（校验第 4 周小流量上线）",
  },
  {
    id: "gw",
    name: "记账网关",
    sub: "加追踪号 · 逐次记账",
    kind: "new",
    at: [COL[2], ROW[0]],
    who: "平台或中间件团队",
    does: "OpenAI 兼容的转发：给每次调用生成追踪号写进请求头，原样转给平台；返回后记一行账（工单号、模型、三段 token、耗时、状态码、响应编号、价目表版本）。只记用量和编号，不记对话正文和密钥。带预算上限。",
    change: "新服务 1 个，无状态，可多副本",
    week: "第 1 周",
    see: "GW_SEE",
  },
  { id: "api", name: "模型平台 API", sub: "OpenAI 兼容接口", kind: "plat", at: [COL[3], ROW[0]], who: "模型平台", does: "执行推理；响应里带用量（含缓存命中）；把请求头里的追踪号在响应头里原样带回。", change: "不改", week: "—", see: "API_SEE" },
  { id: "bill", name: "平台费用明细", sub: "天 × 密钥 × 模型", kind: "plat", at: [COL[4], ROW[0]], who: "模型平台", does: "控制台的费用明细，最细到“天 × 密钥 × 模型”。每天导出一次，用来和账本对账。", change: "不改；需要导出权限", week: "第 1 周" },
  {
    id: "guard",
    name: "改单前校验",
    sub: "政策规则 · 不过就转人工",
    kind: "new",
    at: [COL[1], ROW[1]],
    who: "客服 Agent 应用团队 + 业务与政策",
    does: "包在退票、改签、改行李等写接口前面：拿 Agent 最近一次查到的订单和客户信息，按政策规则判断；不满足就不执行，转坐席并附上理由。只读订单数据，规则带版本号。",
    change: "规则清单 1 份（本例 7 条）、校验层 1 个",
    week: "第 3 周离线回放，第 4 周小流量",
    see: "在实测的 154 次写操作上重放，零误拦（见 05）",
  },
  { id: "order", name: "订单系统", sub: "退票 · 改签 · 行李", kind: "mod", at: [COL[2], ROW[1]], who: "订单系统团队", does: "照常执行改单。另外在订单状态变化（办结、退款、人工改单）时发一条结果事件。", change: "结果事件 1 种格式", week: "第 2 周" },
  { id: "ledger", name: "调用账本", sub: "每次调用一行", kind: "new", at: [COL[3], ROW[1]], who: "平台或中间件团队", does: "记账网关写入的明细表。只存用量，金额按调用当时的价目表版本算，价目表换了也能重算。", change: "表 1 张", week: "第 1 周", see: "原始记录长什么样见 08" },
  { id: "seat", name: "坐席工作台", sub: "转人工 · 人工改单", kind: "mod", at: [COL[0], ROW[1]], who: "客服运营系统团队", does: "接住转人工的单。坐席接手、人工改单、处理时长作为结果事件回写。", change: "结果事件 1 种格式", week: "第 2 周" },
  { id: "claim", name: "客诉与赔付", sub: "投诉 · 补偿流水", kind: "mod", at: [COL[0], ROW[2]], who: "客诉与财务", does: "投诉、补偿、退款差额按订单号回写，作为办错的代价。", change: "结果事件 1 种格式，或每日导出", week: "第 2 周" },
  {
    id: "events",
    name: "结果回写",
    sub: "按订单号挂回工单",
    kind: "new",
    at: [COL[2], ROW[2]],
    who: "数据团队",
    does: "收订单、坐席、客诉三处的事件，按订单号挂回工单号。7 天内的再次来访、人工改单、投诉、补偿，会把当时记为“办成”的单改判。",
    change: "事件接收 1 个、表 1 张",
    week: "第 2 周",
    see: "“办成”怎么判见 04；实测中由评测程序的判定代替",
  },
  {
    id: "settle",
    name: "每日结算与对账",
    sub: "初报 · 回填 · 终值",
    kind: "new",
    at: [COL[3], ROW[3]],
    who: "数据团队",
    does: "每天凌晨跑一次：按工单汇总模型费，按结果事件判定成败、计入人工和赔付，算出当天初报并回头修正过去 7 天；账本与平台费用明细逐行相减。",
    change: "批处理 1 个",
    week: "第 1 周先对账，第 2–3 周加上结果判定和回头修正",
    see: "口径见 04，对账见 08",
  },
  { id: "board", name: "ROI 看板与报警", sub: "每天看，看得出变化", kind: "new", at: [COL[4], ROW[3]], who: "数据团队", does: "每成功完成一单的初报和终值、成本构成、缓存命中率；超出阈值就报警。", change: `看板 1 个、报警规则 ${ALERT_RULES.length} 条`, week: "第 4 周", see: "看板样例见 07" },
];
const N = Object.fromEntries(NODES.map((n) => [n.id, n]));

/* ---------- 连线：折线的拐点（宽版坐标） ---------- */

type Pt = [number, number];
const mid = (id: string): Pt => [N[id].at[0] + NW / 2, N[id].at[1] + NH / 2];
const right = (id: string, dy = 0): Pt => [N[id].at[0] + NW, N[id].at[1] + NH / 2 + dy];
const left = (id: string, dy = 0): Pt => [N[id].at[0], N[id].at[1] + NH / 2 + dy];
const topAt = (id: string, x: number): Pt => [x, N[id].at[1]];
const bottomAt = (id: string, x: number): Pt => [x, N[id].at[1] + NH];

const EDGES: Record<string, { pts: Pt[]; label?: string; at?: Pt; anchor?: "start" | "middle" }> = {
  cust_agent: { pts: [right("cust"), left("agent")] },
  agent_gw: { pts: [right("agent", -10), left("gw", -10)], label: "工单号、版本号", at: [444, 38] },
  gw_api: { pts: [right("gw", -10), left("api", -10)], label: "+ 追踪号", at: [664, 38] },
  api_gw: { pts: [left("api", 12), right("gw", 12)], label: "用量 · 追踪号回显", at: [664, 136] },
  gw_ledger: { pts: [bottomAt("gw", N.gw.at[0] + 40), [N.gw.at[0] + 40, 156], [mid("ledger")[0], 156], topAt("ledger", mid("ledger")[0])] },
  agent_guard: { pts: [bottomAt("agent", mid("agent")[0]), topAt("guard", mid("guard")[0])], label: "要改单", at: [342, 152], anchor: "start" },
  guard_order: { pts: [right("guard"), left("order")], label: "放行", at: [444, 202] },
  guard_seat: { pts: [left("guard"), right("seat")], label: "拦下", at: [224, 202] },
  order_events: { pts: [bottomAt("order", mid("order")[0] + 30), topAt("events", mid("order")[0] + 30)], label: "办结 · 退款", at: [592, 290], anchor: "start" },
  seat_events: { pts: [bottomAt("seat", mid("seat")[0]), [mid("seat")[0], 260], [N.events.at[0] + 40, 260], topAt("events", N.events.at[0] + 40)], label: "接手 · 人工改单", at: [300, 279] },
  claim_events: { pts: [right("claim"), left("events")], label: "投诉 · 补偿", at: [334, 343] },
  events_settle: { pts: [right("events"), [N.settle.at[0] + 50, mid("events")[1]], topAt("settle", N.settle.at[0] + 50)] },
  ledger_settle: { pts: [bottomAt("ledger", N.ledger.at[0] + 130), topAt("settle", N.settle.at[0] + 130)] },
  bill_settle: { pts: [bottomAt("bill", mid("bill")[0]), [mid("bill")[0], 424], [N.settle.at[0] + 164, 424], topAt("settle", N.settle.at[0] + 164)], label: "每天导出", at: [998, 276], anchor: "start" },
  settle_board: { pts: [right("settle"), left("board")] },
};

/* ---------- 场景 ---------- */

interface Scene {
  id: string;
  name: string;
  when: string;
  steps: string[];
  blocked?: string; // 画成“没有执行”的那条
  caption: string;
}
const SCENES: Scene[] = [
  {
    id: "call",
    name: "一次模型调用",
    when: "实时",
    steps: ["cust_agent", "agent_gw", "gw_api", "api_gw", "gw_ledger"],
    caption: "Agent 每调一次模型，记账网关给它加上追踪号转给平台；返回后记一行账：token、缓存命中、耗时、状态码。第 48 单一共 19 次调用；第 18 次就是 Agent 决定取消的那一次，花了 ¥0.0065。",
  },
  {
    id: "write",
    name: "一次改单（第 48 单）",
    when: "实时",
    steps: ["cust_agent", "agent_guard", "guard_seat"],
    blocked: "guard_order",
    caption: "Agent 要执行取消。校验拿它刚查到的订单一看：13 天前创建、基础经济舱、没买保险，不满足取消条件。不执行，转坐席，附上理由。实测里没有这道校验，这一单被直接取消了，按本页的默认单价要多记返工和赔偿 ¥70。",
  },
  {
    id: "result",
    name: "结果回写",
    when: "7 天内",
    steps: ["order_events", "seat_events", "claim_events", "events_settle"],
    caption: "订单办结、坐席接手、人工改单、再次来访、投诉、补偿，按订单号挂回工单号。会话当时记为“办成”的单，7 天内冒出问题就改判。",
  },
  {
    id: "daily",
    name: "每日结算",
    when: "每天凌晨",
    steps: ["ledger_settle", "events_settle", "bill_settle", "settle_board"],
    caption: "按工单汇总模型费，按结果事件判定成败、计入人工和赔付，算出当天初报并修正过去 7 天；账本和平台费用明细逐行相减，差额进报警。",
  },
];

/* ---------- 几何 ---------- */

function polyLen(pts: Pt[]) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return L;
}
function along(pts: Pt[], u: number): Pt {
  let d = polyLen(pts) * Math.min(1, Math.max(0, u));
  for (let i = 1; i < pts.length; i++) {
    const s = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (d <= s || i === pts.length - 1) {
      const k = s ? Math.min(1, d / s) : 0;
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k];
    }
    d -= s;
  }
  return pts[pts.length - 1];
}
const toD = (pts: Pt[]) => pts.map((p, i) => `${i ? "L" : "M"}${p[0]},${p[1]}`).join(" ");
const STEP = 0.95; // 每段动画的秒数
/** 播完连线后停多久：按图注字数，约每秒 9 个字 */
const holdOf = (s: Scene) => Math.max(3, s.caption.length / 9);

/* ---------- 架构图（宽版） ---------- */

function ArchSvg({ scene, sel, onSel, t }: { scene: Scene; sel: string | null; onSel: (id: string) => void; t: number | null }) {
  const active = new Set(scene.steps);
  const on = new Set<string>();
  for (const e of scene.steps) for (const id of Object.keys(N)) if (e.startsWith(id + "_") || e.endsWith("_" + id)) on.add(id);
  if (scene.blocked) for (const id of Object.keys(N)) if (scene.blocked.endsWith("_" + id)) on.add(id);
  const step = t === null ? scene.steps.length : Math.max(0, Math.floor(t / STEP));
  const u = t === null ? 1 : (t % STEP) / STEP;

  return (
    <svg viewBox="0 0 1100 572" className="ar-svg" role="img" aria-label={`系统架构：${scene.name}`}>
      <defs>
        <marker id="ar-h" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" className="ar-head" />
        </marker>
        <marker id="ar-h-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" className="ar-head-on" />
        </marker>
      </defs>
      {/* 三层 */}
      {[
        [0, 274, "实时 · 每次对话"],
        [282, 120, "事后 · 7 天内的业务结果"],
        [410, 162, "每天 · 结算与对账"],
      ].map(([y, h, name]) => (
        <g key={name as string}>
          <rect x={0} y={y as number} width={1100} height={h as number} className="ar-band" />
          <text x={12} y={(y as number) + 22} className="ar-band-t">
            {name}
          </text>
        </g>
      ))}
      {/* 连线 */}
      {Object.entries(EDGES).map(([id, e]) => {
        const isOn = active.has(id);
        const isBlocked = scene.blocked === id;
        const shown = isOn && scene.steps.indexOf(id) < step + (t === null ? 1 : 1);
        return <path key={id} d={toD(e.pts)} className={`ar-edge${shown ? " on" : ""}${isBlocked ? " blocked" : ""}`} markerEnd={isBlocked ? undefined : `url(#${shown ? "ar-h-on" : "ar-h"})`} />;
      })}
      {scene.blocked && (() => {
        const e = EDGES[scene.blocked];
        const [x, y] = along(e.pts, 0.5);
        return (
          <g className="ar-x" transform={`translate(${x},${y})`}>
            <circle r={11} />
            <path d="M-5,-5 L5,5 M5,-5 L-5,5" />
          </g>
        );
      })()}
      {/* 当前场景的连线说明 */}
      {scene.steps.map((id, i) => {
        const e = EDGES[id];
        if (!e.label || !e.at || i > step) return null;
        const [x, y] = e.at;
        return (
          <text key={id} x={x} y={y} className="ar-elabel" textAnchor={e.anchor ?? "middle"}>
            {e.label}
          </text>
        );
      })}
      {scene.blocked && (
        <text x={444} y={164} className="ar-elabel blocked" textAnchor="middle">
          没有执行
        </text>
      )}
      {/* 部件 */}
      {NODES.map((n) => (
        <g
          key={n.id}
          className={`ar-node k-${n.kind}${on.has(n.id) ? " on" : ""}${sel === n.id ? " sel" : ""}`}
          transform={`translate(${n.at[0]},${n.at[1]})`}
          tabIndex={0}
          role="button"
          aria-label={`${n.name}：${KIND[n.kind]}`}
          onClick={() => onSel(n.id)}
          onKeyDown={(ev) => (ev.key === "Enter" || ev.key === " ") && (ev.preventDefault(), onSel(n.id))}
        >
          <rect width={NW} height={NH} className="ar-box" />
          {n.kind === "new" && <rect width={6} height={NH} className="ar-new-bar" />}
          <text x={16} y={28} className="ar-name">
            {n.name}
          </text>
          <text x={16} y={50} className="ar-sub">
            {n.sub}
          </text>
        </g>
      ))}
      {/* 光点 */}
      {t !== null &&
        step < scene.steps.length &&
        (() => {
          const e = EDGES[scene.steps[step]];
          const [x, y] = along(e.pts, u);
          return <circle cx={x} cy={y} r={7} className={`ar-pulse${scene.steps[step] === "guard_seat" ? " hold" : ""}`} />;
        })()}
    </svg>
  );
}

/* ---------- 窄屏：按场景列出步骤 ---------- */

function ArchSteps({ scene }: { scene: Scene }) {
  const ids = Object.keys(N);
  const ends = (e: string): [string, string] => [ids.find((id) => e.startsWith(id + "_"))!, ids.find((id) => e.endsWith("_" + id))!];
  const items: { node: string; via?: string; blocked?: boolean }[] = [];
  for (const e of scene.steps) {
    const [a, b] = ends(e);
    if (items[items.length - 1]?.node !== a) items.push({ node: a });
    items.push({ node: b, via: EDGES[e].label ?? "" });
  }
  if (scene.blocked) items.push({ node: ends(scene.blocked)[1], via: "校验没有放行，没有执行", blocked: true });
  return (
    <ol className="ar-steps">
      {items.map((it, i) => {
        const n = N[it.node];
        return (
          <li key={`${it.node}${i}`} className={`k-${n.kind}${it.blocked ? " blocked" : ""}`}>
            {i > 0 && <p className="ar-via">{it.via ? `${it.blocked ? "✕" : "↓"} ${it.via}` : "↓"}</p>}
            <b>{n.name}</b>
            <span>{n.sub}</span>
            <em>{KIND[n.kind]}</em>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------- 动画时钟 ---------- */

/** 场景时钟：只在播放时走；悬停或聚焦在图上时暂停，不重来 */
function useSceneClock(key: number, total: number, playing: boolean, paused: boolean, onEnd: () => void) {
  const [t, setT] = useState(0);
  const endRef = useRef(onEnd);
  endRef.current = onEnd;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  useEffect(() => {
    setT(0);
    if (!playing) return;
    let raf = 0;
    let last = -1;
    let el = 0;
    const tick = (now: number) => {
      if (last >= 0 && !pausedRef.current) el += Math.max(0, now - last) / 1000;
      last = now;
      if (el > total) {
        endRef.current();
        return;
      }
      setT(el);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [key, total, playing]);
  return t;
}

/* ---------- 本节 ---------- */

const TEAMS: { who: string; what: string; size: string; week: string }[] = [
  { who: "客服 Agent 应用", what: "模型地址指向记账网关；每次调用带工单号、版本号两个请求头；改单类工具先过改单前校验", size: "配置 1 处、请求头 2 个、接校验 1 处", week: "第 1 周；校验第 4 周小流量" },
  { who: "平台或中间件", what: "部署记账网关（无状态，可多副本），账本落库；每天导出平台费用明细", size: "新服务 1 个、表 1 张", week: "第 1 周" },
  { who: "订单、坐席、客诉系统", what: "按同一种格式发结果事件；暂时没有消息队列的，先每天导出一次", size: "事件 1 种格式、6 类", week: "第 2 周" },
  { who: "业务与政策", what: "定“办成”的判据；把能事先判断的政策写成规则（本例 7 条）", size: "规则清单 1 份", week: "第 2 周" },
  { who: "数据", what: "每日对账；结果回写、每日结算、看板和报警", size: "批处理 1 个、看板 1 个", week: "第 1 周对账；其余第 2–4 周" },
];

const NFR: { t: string; d: string }[] = [
  { t: "不碰对话正文", d: "网关只记用量和编号，不存对话内容，不落密钥。" },
  { t: "网关故障不影响业务", d: "Agent 可切回直连平台；那段时间的花费只能从平台费用明细按天补齐，丢的是“归到哪一单”。" },
  { t: "结算不在调用链路上", d: "每天离线跑，算错可以重算；账本只存用量，价目表换了也能重算金额。" },
  { t: "校验只读不写", d: "只读订单数据做判断；规则带版本号，拦下的单附理由给坐席，便于复核误拦。" },
];

export function Tech({ summary }: { summary: Summary }) {
  const reduced = useReducedMotion();
  const [ref, W] = useWidth<HTMLDivElement>(1100);
  const narrow = W < 860;
  const [si, setSi] = useState(0);
  const [auto, setAuto] = useState(true);
  const [sel, setSel] = useState<string | null>("gw");
  const scene = SCENES[si];
  const total = scene.steps.length * STEP + holdOf(scene);
  const [paused, setPaused] = useState(false);
  const [loop, setLoop] = useState(0);
  // 不在屏幕上、打印时都不播：打印给最终状态
  const [inView, setInView] = useState(false);
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    const on = () => setPrinting(true);
    const off = () => setPrinting(false);
    window.addEventListener("beforeprint", on);
    window.addEventListener("afterprint", off);
    return () => {
      io.disconnect();
      window.removeEventListener("beforeprint", on);
      window.removeEventListener("afterprint", off);
    };
  }, [ref]);
  const still = !!reduced || printing;
  const t = useSceneClock(si * 1000 + loop, total, !still && !narrow && inView, paused, () => {
    if (auto) setSi((i) => (i + 1) % SCENES.length);
    else setLoop((k) => k + 1); // 手动选的这一幕：再播一遍
  });
  // 手动选了场景就不再自动换
  const pick = (i: number) => {
    setAuto(false);
    setSi(i);
  };
  const gwx = summary.gateway;
  const SEE: Record<string, string> = {
    GW_SEE: `实测中正式采集的 ${int(gwx.proxied)} 次调用全部经过它（另 ${gwx.reconstructed} 次连通性测试早于它，事后按平台响应补记）；账本与平台账单逐行一致。原型的记录里还没有工单号和价目表版本，靠响应编号把调用和对话对上，上线时补这两个字段（见 08）`,
    API_SEE: `实测 ${int(gwx.proxied)} 次里 ${int(gwx.echoed)} 次原样带回了追踪号；没带回的 ${gwx.not_echoed.length} 次是网关等到超时、没有收到响应（见 08）`,
  };
  const node = sel ? N[sel] : null;
  const writes = useMemo(() => Object.values(summary.guard.runs).reduce((a, r) => a + r.writes, 0), [summary]);

  return (
    <section className="sec sec-tech" id="tech" aria-labelledby="tech-t">
      <SecHead id="tech" tags={<><Tag kind="real">记账网关为实测</Tag><Tag kind="whatif">其余为设计</Tag></>} />

      <div className="ar" ref={ref}>
        <div className="ar-bar">
          <div className="tabs" role="tablist" aria-label="看哪一条链路">
            {SCENES.map((s, i) => (
              <button key={s.id} role="tab" aria-selected={i === si} className={i === si ? "on" : ""} onClick={() => pick(i)}>
                {s.name}
                <small>{s.when}</small>
                {i === si && !still && !narrow && inView && <i className="ar-prog" style={{ transform: `scaleX(${Math.min(1, t / total)})` }} aria-hidden="true" />}
              </button>
            ))}
          </div>
          <p className="ar-legend" aria-hidden="true">
            {(Object.keys(KIND) as Kind[]).map((k) => (
              <span key={k}>
                <i className={`k-${k}`} />
                {KIND[k]}
              </span>
            ))}
          </p>
        </div>

        {narrow ? (
          <div className="ar-narrow">
            <p className="ar-cap">{scene.caption}</p>
            <ArchSteps scene={scene} />
          </div>
        ) : (
          <figure className="ar-fig" onPointerEnter={() => setPaused(true)} onPointerLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
            <ArchSvg scene={scene} sel={sel} onSel={setSel} t={still || !inView ? null : t} />
            <p className="ar-cap ar-cap-in">
              <b>{scene.name}</b>
              {scene.caption}
            </p>
          </figure>
        )}

        {node && !narrow && (
          <div className={`ar-card k-${node.kind}`} aria-live="polite">
            <p className="ar-card-k">
              <i className={`k-${node.kind}`} />
              {KIND[node.kind]}
            </p>
            <h3>{node.name}</h3>
            <dl>
              <dt>做什么</dt>
              <dd>{node.does}</dd>
              <dt>谁来做</dt>
              <dd>{node.who}</dd>
              <dt>改动量</dt>
              <dd>{node.change}</dd>
              <dt>什么时候</dt>
              <dd>{node.week}</dd>
              {node.see && (
                <>
                  <dt>本页依据</dt>
                  <dd>{SEE[node.see] ?? node.see}</dd>
                </>
              )}
            </dl>
            <p className="ar-card-hint">点图上任一部件，看它要做什么</p>
          </div>
        )}
      </div>

      <TechDetail writes={writes} proxied={gwx.proxied} />

      <Scope id="tech" />
    </section>
  );
}

/** 06 节动画以下的部分：接口约定、三张表、分工。和动画无关，单独缓存，动画每帧不重算它们 */
const TechDetail = memo(function TechDetail({ writes, proxied }: { writes: number; proxied: number }) {
  return (
    <>
        <div className="ct">
          <h3>接口约定：研发要对齐的四件事</h3>
          <div className="ct-grid">
            <figure className="ct-card">
              <figcaption>
                <Flow from="agent" to="gw" />
                <span>改一处配置，加两个请求头；取值为示例</span>
              </figcaption>
              <pre>
                <span className="c">{"# 模型地址：原来指向平台，改成指向网关\n"}</span>
                {"base_url    = "}
                <span className="v">{"https://<记账网关>/v1\n\n"}</span>
                <span className="c">{"# 每次调用都带上\n"}</span>
                {"X-Task-Id   : "}
                <span className="v">{"T20261214-000048"}</span>
                <span className="c">{"   工单号\n"}</span>
                {"X-Release   : "}
                <span className="v">{"agent-2026.12.1"}</span>
                <span className="c">{"    提示词和工具的版本"}</span>
              </pre>
            </figure>
            <figure className="ct-card">
              <figcaption>
                <Flow from="gw" to="api" />
                <span>网关自动做，应用不用管</span>
              </figcaption>
              <pre>
                {"X-Trace-Id  : "}
                <span className="v">{"01JF8Q3M5RZ7"}</span>
                <span className="c">{"\n# 网关生成的唯一编号；平台在响应头里原样带回\n# 本次原型用“批次-序号”，如 air-zh-v32-01179\n\n"}</span>
                <span className="c">{"# 返回后记一行账\n"}</span>
                {"工单号 · 模型 · 未命中/命中缓存/输出 token\n耗时 · 状态码 · 响应编号 · 价目表版本\n"}
                <span className="c">{"# 网关不记状态：调用序号在每日结算时按时间排"}</span>
              </pre>
            </figure>
            <figure className="ct-card">
              <figcaption>
                <Flow from="biz" to="events" />
                <span>订单、坐席、客诉共用一种格式</span>
              </figcaption>
              <pre>
                {"{ "}
                <span className="k">"order_id"</span>
                {": "}
                <span className="v">"3RK2T9"</span>
                {",\n  "}
                <span className="k">"kind"</span>
                {": "}
                <span className="v">"manual_fix"</span>
                {",\n  "}
                <span className="k">"occurred_at"</span>
                {": "}
                <span className="v">"2026-12-16T10:02+08:00"</span>
                {",\n  "}
                <span className="k">"handled_minutes"</span>
                {": "}
                <span className="v">12</span>
                {",  "}
                <span className="k">"amount"</span>
                {": "}
                <span className="v">0</span>
                {" }\n"}
                <span className="c">{"# kind：closed 办结 · handoff 转人工 · reopen 再次来访\n#       manual_fix 人工改单 · complaint 投诉 · compensation 补偿"}</span>
              </pre>
            </figure>
            <figure className="ct-card">
              <figcaption>
                <Flow from="agent" to="guard" />
                <span>包在写接口前，不改订单系统</span>
              </figcaption>
              <pre>
                {"check(动作, 参数, 最近一次查到的订单)\n  → "}
                <span className="v">放行</span>
                {"  或  "}
                <span className="v">拦下(规则编号, 理由)</span>
                {"\n"}
                <span className="c">{"# 拦下：不执行，转坐席，附上理由\n\n"}</span>
                <span className="c">{"# 例：取消资格，满足其一才放行\n"}</span>
                {"下单 24 小时内 或 航司取消了航班 或 公务舱\n"}
                <span className="c">{"# 买了保险的要看取消理由，规则判断不了，另做语义检查"}</span>
              </pre>
            </figure>
          </div>
        </div>

        <div className="er">
          <h3>三张表，两把钥匙</h3>
          <div className="er-grid">
            <div className="er-t k-new">
              <p className="er-h">调用表 <small>每次模型调用一行 · 网关写</small></p>
              <ul>
                <li><b>工单号</b>、追踪号（调用序号结算时按时间排）</li>
                <li>模型、应用版本</li>
                <li>未命中缓存、命中缓存、输出 token</li>
                <li>耗时、状态码、响应编号</li>
                <li>价目表版本</li>
              </ul>
            </div>
            <p className="er-k" aria-hidden="true">
              <span>工单号</span>
            </p>
            <div className="er-t k-mod">
              <p className="er-h">工单表 <small>每次客户来访一行 · Agent 应用写</small></p>
              <ul>
                <li><b>工单号</b>、<b>订单号</b>、开始时间</li>
                <li>客户要办什么：退票、改签、行李…</li>
                <li>怎么结束的：正常、转人工、超时、报错</li>
                <li>当前判定的结果，判定截至哪天</li>
              </ul>
            </div>
            <p className="er-k" aria-hidden="true">
              <span>订单号</span>
            </p>
            <div className="er-t k-new">
              <p className="er-h">结果事件表 <small>业务系统回写</small></p>
              <ul>
                <li><b>订单号</b>、发生时间</li>
                <li>类型：办结、转人工、再次来访、人工改单、投诉、补偿</li>
                <li>人工处理时长（× 工时单价 = 人工成本）</li>
                <li>补偿或损失金额</li>
              </ul>
            </div>
          </div>
        </div>

        <div className="tm">
          <h3>谁改什么，什么时候</h3>
          <div className="dw-table-wrap">
            <table className="tm-t">
              <thead>
                <tr>
                  <th>团队</th>
                  <th>要做的事</th>
                  <th>改动量</th>
                  <th>时间（对应 09 落地）</th>
                </tr>
              </thead>
              <tbody>
                {TEAMS.map((r) => (
                  <tr key={r.who}>
                    <th>{r.who}</th>
                    <td>{r.what}</td>
                    <td className="tm-size">{r.size}</td>
                    <td className="tm-wk">{r.week}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="nfr">
            {NFR.map((x) => (
              <li key={x.t}>
                <b>{x.t}</b>
                <span>{x.d}</span>
              </li>
            ))}
          </ul>
          <p className="tm-n">改单前校验在实测的 {writes} 次写操作上重放过，零误拦；记账网关在实测中承接了正式采集的全部 {int(proxied)} 次调用。</p>
        </div>
    </>
  );
});

/** 接口约定的标题：谁调用谁，用和架构图同款的部件方块画出来 */
const FLOW_PART: Record<string, { name: string; kind: Kind }> = {
  agent: { name: "客服 Agent 应用", kind: "mod" },
  gw: { name: "记账网关", kind: "new" },
  api: { name: "模型平台 API", kind: "plat" },
  biz: { name: "订单 · 坐席 · 客诉", kind: "mod" },
  events: { name: "结果回写", kind: "new" },
  guard: { name: "改单前校验", kind: "new" },
};
function Flow({ from, to }: { from: string; to: string }) {
  const a = FLOW_PART[from];
  const b = FLOW_PART[to];
  return (
    <b className="ct-flow" aria-label={`${a.name} 调用 ${b.name}`}>
      <i className={`ct-part k-${a.kind}`}>{a.name}</i>
      <svg className="ct-arrow" viewBox="0 0 28 12" aria-hidden="true">
        <path d="M0 6h22" />
        <path d="M20 1l6 5-6 5" />
      </svg>
      <i className={`ct-part k-${b.kind}`}>{b.name}</i>
    </b>
  );
}
