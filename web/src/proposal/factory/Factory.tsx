import { Fragment, memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useInView, useReducedMotion } from "motion/react";
import { cny, int } from "../../lib/format";
import type { CallMap, Params, Summary } from "../../lib/types";
import { More, useDrawer } from "../Drawer";
import { OUTCOME, assumptionsDrawer, taskDrawer } from "../drawers";
import { Scope, SecHead, Tag } from "../ui";
import { U, faces, flat, isoSort, line, proj, quad, type Box, type V3 } from "./iso";
import { API, BAYS, BELT_Z, CUBE, FIXTURES, LANE_BELT_END, LANE_Y, MACHINE, PALLET_Z, PULSE, TRAY, X, binBox, buildPlan, countUpTo, meters, posAt, type Lane, type Part, type Plan } from "./sim";

// ---------- 配色：沿用全站的纸色、墨色；橙红只给“办错”和它带来的返工、赔偿 ----------
type Skin = [string, string, string]; // 顶面、左下面、右下面
const SKIN: Record<string, Skin> = {
  plinthTop: ["#efece4", "#dcd7cb", "#cbc5b7"],
  pallet: ["#e2ddd1", "#cdc6b6", "#bcb4a2"],
  belt: ["#3b3a37", "#232220", "#161615"],
  machine: ["#2b2a28", "#151514", "#0a0a0a"],
  gate: ["#6b6964", "#4f4d49", "#3b3a37"],
  white: ["#ffffff", "#ebe8e1", "#d7d3ca"],
  desk: ["#ffffff", "#e6e2da", "#d0cbc0"],
  person: ["#8a8780", "#6e6b65", "#5a5853"],
  bench: ["#ffc8b4", "#f6f3ec", "#dfdace"],
  personRework: ["#f4a283", "#e3805d", "#c9673f"],
  cubeNew: ["#ffffff", "#e9e6df", "#cfcabf"],
  cubeOk: ["#ffffff", "#e9e6df", "#cfcabf"],
  cubeHuman: ["#bdb9b1", "#9d9991", "#85827b"],
  cubeWrong: ["#ff7a52", "#ff3d00", "#d63300"],
  fee: ["#3a3937", "#161615", "#000000"],
  handoff: ["#bdb9b1", "#9d9991", "#85827b"],
  reworkT: ["#ffc8b4", "#ffa585", "#ee8a66"],
  comp: ["#ff7a52", "#ff3d00", "#d63300"],
};
const CUBE_SKIN: Record<Lane, Skin> = { ok: SKIN.cubeOk, human: SKIN.cubeHuman, wrong: SKIN.cubeWrong };

/** 四项成本柱：同一把尺，柱高 = 金额。虚线把每个花钱的环节连到它的柱子 */
const TOWER: { part: Part; label: string; x: number; skin: Skin; pipe: V3[] }[] = [
  { part: "fee", label: "模型费", x: 8.4, skin: SKIN.fee, pipe: [[API.x + API.w, -8.85, 0.02], [8.4, -8.85, 0.02]] },
  { part: "handoff", label: "人工接手", x: 12.6, skin: SKIN.handoff, pipe: [[13.9, -1.35, 0.02], [13.35, -1.35, 0.02], [13.35, -8.1, 0.02]] },
  { part: "rework", label: "返工", x: 15.6, skin: SKIN.reworkT, pipe: [[16.0, 2.7, 0.02], [16.35, 2.7, 0.02], [16.35, -8.1, 0.02]] },
  { part: "comp", label: "赔偿", x: 18.6, skin: SKIN.comp, pipe: [[19.0, 2.8, 0.02], [19.35, 2.8, 0.02], [19.35, -8.1, 0.02]] },
];
const TOWER_Y = -9.6;
const TOWER_W = 1.5;
const TOWER_MAX_H = 6.4; // 最高的一根柱子（三个模型里最大的一项）有多高
const CABLE_Y0 = API.y + API.d;
const CABLES = [5.3, 5.9, 6.5];
/** 花钱的那一刻，在哪儿冒出“+¥” */
const FLOAT_AT: Partial<Record<Part, V3>> = { handoff: [17.5, -1.35, 0.5], rework: [16.4, 2.85, 0.95], comp: [18.1, 2.83, 1.4] };
const FLOAT_LIFE = 0.7;

type SolidProps = { b: Box; skin: Skin; stroke?: string; sig?: string; children?: ReactNode };
/**
 * 立体块每帧都会重算，但大多数（传送带、机器、柜台）一动不动。
 * sig 是这个块上会变的东西的摘要：块的位置、颜色和 sig 都没变，就复用上一帧，不重新比对它的子元素。
 */
const sameSolid = (a: SolidProps, z: SolidProps) =>
  a.skin === z.skin &&
  a.stroke === z.stroke &&
  a.sig === z.sig &&
  a.b.x === z.b.x && a.b.y === z.b.y && a.b.z === z.b.z && a.b.w === z.b.w && a.b.d === z.b.d && a.b.h === z.b.h &&
  (a.sig !== undefined || (a.children == null && z.children == null));
const SolidM = memo(Solid, sameSolid);

function Solid({ b, skin, stroke = "rgba(17,17,17,.28)", children }: SolidProps) {
  const f = faces(b);
  return (
    <g>
      <polygon points={f.left} fill={skin[1]} stroke={stroke} strokeWidth={0.6} strokeLinejoin="round" />
      <polygon points={f.right} fill={skin[2]} stroke={stroke} strokeWidth={0.6} strokeLinejoin="round" />
      <polygon points={f.top} fill={skin[0]} stroke={stroke} strokeWidth={0.6} strokeLinejoin="round" />
      {children}
    </g>
  );
}

/** 画在一个立体块朝前（+y）那一面上的东西：把面内坐标（向右、向下，单位像素）变到屏幕 */
function onFront(b: Box, x: number, z: number) {
  const [ox, oy] = proj([x, b.y + b.d, z]);
  return `matrix(${Math.cos(Math.PI / 6)},0.5,0,1,${ox.toFixed(2)},${oy.toFixed(2)})`;
}

/** “重做”的箭头：顺时针一圈，箭头在上 */
function ReDo({ transform, on }: { transform: string; on: boolean }) {
  const r = 7.6;
  const a0 = (10 * Math.PI) / 180;
  const a1 = (-70 * Math.PI) / 180;
  const p = (a: number) => [r * Math.cos(a), r * Math.sin(a)];
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  const tx = -Math.sin(a1);
  const ty = Math.cos(a1);
  const nx = Math.cos(a1);
  const ny = Math.sin(a1);
  const head = [
    [x1 + tx * 5.6, y1 + ty * 5.6],
    [x1 + nx * 4.4, y1 + ny * 4.4],
    [x1 - nx * 4.4, y1 - ny * 4.4],
  ];
  return (
    <g transform={transform} className={`f-redo${on ? " on" : ""}`}>
      <path d={`M${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 1 1 ${x1.toFixed(2)},${y1.toFixed(2)}`} />
      <polygon points={head.map((q) => q.map((n) => n.toFixed(2)).join(",")).join(" ")} />
      <text x={13} className="f-sign-word" dominantBaseline="central">
        返工
      </text>
    </g>
  );
}

interface Item {
  key: string;
  box: Box;
  el: ReactNode;
}

function useMedia(q: string) {
  const [on, setOn] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setOn(mq.matches);
    f();
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, [q]);
  return on;
}

// ---------- 可以放大看的环节 ----------
type StationId = "intake" | "api" | "agent" | "human" | "wrong" | "out" | "towers";
const STATIONS: { id: StationId; name: string; area: [number, number, number, number, number] }[] = [
  { id: "intake", name: "待处理工单", area: [-0.2, -3, 3.1, 3, 0.8] },
  { id: "api", name: "模型 API", area: [4.2, -9.6, 7.6, -1.4, 2.6] },
  { id: "agent", name: "客服 Agent", area: [4.3, -1.5, 10.6, 1.5, 1.8] },
  { id: "human", name: "人工坐席", area: [13.5, -2.7, 16.5, -0.6, 1.2] },
  { id: "wrong", name: "返工与赔偿", area: [13.3, 1.7, 19.3, 3.45, 1.4] },
  { id: "out", name: "办结", area: [21.0, -5.6, 23.8, 5.6, 1.2] },
  { id: "towers", name: "四项成本", area: [8.2, -9.8, 20.3, -7.9, 6.6] },
];
type Rect = [number, number, number, number];

/** 底板和贴地的东西：网格、通道底色、电缆、连到成本柱的虚线、分流处的斜带 */
function buildGround() {
  const base: Box = { x: -1.2, y: -10.6, z: -0.7, w: 25.6, d: 17.4, h: 0.7 };
  const bf = faces(base);
  const g: ReactNode[] = [
    <g key="base">
      <polygon points={bf.left} fill={SKIN.plinthTop[1]} />
      <polygon points={bf.right} fill={SKIN.plinthTop[2]} />
      <polygon points={bf.top} fill={SKIN.plinthTop[0]} />
    </g>,
  ];
  for (let x = 0; x <= 24; x += 1) g.push(<polyline key={`gx${x}`} points={flat(x, base.y, 0, base.d)} className="f-grid" />);
  for (let y = -10; y <= 6; y += 1) g.push(<polyline key={`gy${y}`} points={flat(base.x, y, base.w, 0)} className="f-grid" />);
  g.push(<polygon key="lane-h" points={flat(X.laneStart - 0.2, LANE_Y.human - 0.75, LANE_BELT_END - X.laneStart + 0.2, 1.5, 0.01)} className="f-lane f-lane-human" />);
  g.push(<polygon key="lane-w" points={flat(X.laneStart - 0.2, LANE_Y.wrong - 0.75, LANE_BELT_END - X.laneStart + 0.2, 1.5, 0.01)} className="f-lane f-lane-wrong" />);
  for (const cx of CABLES) g.push(<polyline key={`cab${cx}`} points={flat(cx, CABLE_Y0, 0, MACHINE.y - CABLE_Y0, 0.02)} className="f-cable" />);
  for (const tw of TOWER) g.push(<polyline key={`pipe-${tw.part}`} points={tw.pipe.map((q) => proj(q).join(",")).join(" ")} className={`f-pipe p-${tw.part}`} />);
  for (const lane of ["ok", "human", "wrong"] as Lane[]) {
    const ly = LANE_Y[lane];
    g.push(
      <polygon key={`fork-${lane}`} points={quad([X.split - 0.2, -0.36, BELT_Z], [X.split - 0.2, 0.36, BELT_Z], [X.laneStart, ly + 0.36, BELT_Z], [X.laneStart, ly - 0.36, BELT_Z])} fill={SKIN.belt[0]} stroke="rgba(0,0,0,.4)" strokeWidth={0.6} />,
    );
  }
  return { g, base };
}

/** 成本柱的高度：1 元多高。三个模型共用一把尺，换模型时柱子的高低可以直接比 */
function towerScale(summary: Summary) {
  const max = Math.max(...summary.models.flatMap((m) => [m.breakdown.rework, m.breakdown.compensation, m.breakdown.handoff_planned + m.breakdown.handoff_failure]));
  return TOWER_MAX_H / max;
}

/** 画面范围：底板四角，加上柱子可能长到的最高处和柱顶读数 */
function viewBox(base: Box, tallest: Record<Part, number>) {
  const corners: V3[] = [];
  for (const x of [base.x, base.x + base.w]) for (const y of [base.y, base.y + base.d]) for (const z of [base.z, 0]) corners.push([x, y, z]);
  for (const tw of TOWER) corners.push([tw.x, TOWER_Y, tallest[tw.part] + 2.3], [tw.x + TOWER_W, TOWER_Y + TOWER_W, tallest[tw.part] + 2.3]);
  const ps = corners.map(proj);
  const xs = ps.map((p) => p[0]);
  const ys = ps.map((p) => p[1]);
  const minX = Math.min(...xs) - 8;
  const minY = Math.min(...ys) - 8;
  return { x: minX, y: minY, w: Math.max(...xs) + 8 - minX, h: Math.max(...ys) + 40 - minY };
}

const money = (part: Part, v: number) => cny(v, { digits: part === "fee" ? 2 : 0 });

/** 第 03 节：一批工单的全过程。只有一个时钟，画面和读数都由它算出 */
export function Factory({ summary, maps }: { summary: Summary; maps: Record<string, CallMap> }) {
  const reduced = useReducedMotion();
  const P: Params = Object.fromEntries(Object.entries(summary.params).map(([k, v]) => [k, v.value])) as unknown as Params;
  const runs = summary.models.map((m) => m.run);
  const [run, setRun] = useState(runs.includes("air-zh-v32") ? "air-zh-v32" : runs[0]);
  const model = summary.models.find((m) => m.run === run)!;
  const plan: Plan = useMemo(() => buildPlan(maps[run], P), [run, maps]); // eslint-disable-line react-hooks/exhaustive-deps
  const ground = useMemo(buildGround, []);
  const k = useMemo(() => towerScale(summary), [summary]);
  const vb = useMemo(() => {
    const tallest = { fee: 0, handoff: 0, rework: 0, comp: 0 } as Record<Part, number>;
    for (const mm of summary.models) {
      const b = mm.breakdown;
      const v: Record<Part, number> = { fee: b.model_on_success + b.model_on_failure, handoff: b.handoff_planned + b.handoff_failure, rework: b.rework, comp: b.compensation };
      for (const part of Object.keys(v) as Part[]) tallest[part] = Math.max(tallest[part], v[part] * k);
    }
    return viewBox(ground.base, tallest);
  }, [ground, summary, k]);

  // ---------- 镜头：全景或某个环节 ----------
  const open = useDrawer();
  const [focus, setFocus] = useState<StationId | null>(null);
  // 窄屏：明细卡片排在舞台下面，镜头不必给它让位；手机上标注太小，改用环节按钮
  const stacked = useMedia("(max-width: 1100px)");
  const narrow = useMedia("(max-width: 760px)");
  const full: Rect = [vb.x, vb.y, vb.w, vb.h];
  const target = (id: StationId | null): Rect => {
    if (!id) return full;
    const [x0, y0, x1, y1, zt] = STATIONS.find((st) => st.id === id)!.area;
    const ps: [number, number][] = [];
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [0, zt]) ps.push(proj([x, y, z]));
    const xs = ps.map((q) => q[0]);
    const ys = ps.map((q) => q[1]);
    let w = Math.max(...xs) - Math.min(...xs) + 60;
    let h = Math.max(...ys) - Math.min(...ys) + 60;
    // 右边留给明细卡片：环节放在画面左侧六成（窄屏卡片在下面，不用让）
    if (!stacked) w = w / 0.6;
    const aspect = vb.w / vb.h;
    if (w / h > aspect) h = w / aspect;
    else w = h * aspect;
    w = Math.min(w, vb.w);
    h = w / aspect;
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2 + (stacked ? 0 : w * 0.2);
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    return [cx - w / 2, cy - h / 2, w, h];
  };
  const [cam, setCam] = useState<Rect>(full);
  const camRef = useRef<Rect>(full);
  useEffect(() => {
    const from = camRef.current;
    const to = target(focus);
    if (reduced) {
      camRef.current = to;
      setCam(to);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const u0 = Math.min(1, (now - t0) / 700);
      const u = u0 < 0.5 ? 4 * u0 * u0 * u0 : 1 - Math.pow(-2 * u0 + 2, 3) / 2;
      const w = Math.exp(Math.log(from[2]) + (Math.log(to[2]) - Math.log(from[2])) * u);
      const h = (w * from[3]) / from[2];
      const cx = from[0] + from[2] / 2 + (to[0] + to[2] / 2 - from[0] - from[2] / 2) * u;
      const cy = from[1] + from[3] / 2 + (to[1] + to[3] / 2 - from[1] - from[3] / 2) * u;
      const r: Rect = [cx - w / 2, cy - h / 2, w, h];
      camRef.current = r;
      setCam(r);
      if (u0 < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [focus, vb, stacked]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!focus) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setFocus(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focus]);
  const zoomed = cam[2] < vb.w * 0.98;

  // ---------- 时钟 ----------
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const tRef = useRef(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const seen = useInView(stageRef, { once: true, amount: 0.35 });
  // 滚出视口就停表，回来接着播：不在屏幕上的动画不占主线程
  const inView = useInView(stageRef, { amount: 0 });
  const setClock = (v: number) => {
    tRef.current = v;
    setT(v);
  };
  useEffect(() => {
    if (!seen) return;
    if (reduced) setClock(plan.T);
    else {
      setClock(0);
      setPlaying(true);
    }
  }, [seen]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!playing || !inView) return;
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const next = Math.min(plan.T, tRef.current + dt * speed);
      setClock(next);
      if (next >= plan.T) {
        setPlaying(false);
        return;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, plan, inView]);
  // 打印时直接给终态
  useEffect(() => {
    const onPrint = () => setClock(plan.T);
    window.addEventListener("beforeprint", onPrint);
    return () => window.removeEventListener("beforeprint", onPrint);
  }, [plan]);
  const switchRun = (r: string) => {
    setRun(r);
    setClock(0);
    setPlaying(!reduced);
  };
  const replay = () => {
    setClock(0);
    setPlaying(true);
  };

  // ---------- 这一刻 ----------
  const m = meters(plan, t);
  const ended = t >= plan.T - 1e-6;
  const perDone = m.done ? m.total / m.done : null;
  const human = P.human_baseline;
  const inside = plan.orders.filter((o) => t >= o.tIn && t < o.tOut);

  // 客服 Agent 顶上的并发位：有单在办时变浅，调用模型的那一下变白；办错的那次改单调用是橙色
  const busy = new Set(inside.map((o) => o.bay));
  const flash = new Map<number, boolean>();
  for (let i = countUpTo(plan.calls, t - 0.12); i < countUpTo(plan.calls, t); i++) {
    const c = plan.calls[i];
    flash.set(c.bay, (flash.get(c.bay) ?? false) || c.bad);
  }
  const bayCls = Array.from({ length: BAYS }, (_, i) => (flash.has(i) ? (flash.get(i) ? "bay bay-bad" : "bay bay-call") : busy.has(i) ? "bay bay-busy" : "bay"));
  const lights = bayCls.map((cls, i) => <polygon key={`bay${i}`} points={flat(X.machineIn + 0.3 + i * 0.58, -0.55, 0.42, 1.1, MACHINE.h + 0.01)} className={cls} />);
  // 模型 API 正面的指示灯：每条电缆一个，有调用发出时亮
  const sent = new Set<number>();
  for (let i = countUpTo(plan.calls, t + PULSE - 0.15); i < countUpTo(plan.calls, t + PULSE); i++) sent.add(plan.calls[i].bay % 3);
  // 已经付出去的笔数：单子走到那个环节才算（和“+¥”同一刻）
  const paid = { handoff: Math.round(m.handoff / P.handoff_cost), rework: Math.round(m.rework / P.rework_cost), comp: Math.round(m.comp / P.compensation) };
  // 赔偿柜台：每赔一单，台面上多一枚，五枚一摞
  const COIN_R = 0.19;
  const COIN_H = 0.09;
  const coinEls: ReactNode[] = [];
  for (let i = 0; i < Math.min(20, paid.comp); i++) {
    const c = Math.floor(i / 5);
    const [cx, cy] = proj([17.36 + c * 0.44, 2.83, 0.72 + ((i % 5) + 1) * COIN_H]);
    const rx = COIN_R * Math.SQRT2 * Math.cos(Math.PI / 6) * U;
    const ry = COIN_R * Math.SQRT2 * 0.5 * U;
    const h = COIN_H * U;
    coinEls.push(
      <g key={`coin${i}`} className="coin">
        <path d={`M${cx - rx},${cy} L${cx - rx},${cy + h} A${rx},${ry} 0 0 0 ${cx + rx},${cy + h} L${cx + rx},${cy} Z`} className="coin-side" />
        <ellipse cx={cx} cy={cy} rx={rx} ry={ry} className="coin-top" />
      </g>,
    );
  }
  // 返工台：一单正在返工时，台前的箭头亮起
  const reworking = plan.money.some((e) => e.part === "rework" && t >= e.t - 0.35 && t < e.t + 0.35);

  const items: Item[] = FIXTURES.map((f) => {
    let extra: ReactNode = null;
    let stroke: string | undefined;
    let sig = "s";
    if (f.key === "machine") {
      stroke = "rgba(0,0,0,.6)";
      sig = bayCls.join();
      const door = faces({ x: MACHINE.x + MACHINE.w, y: -0.3, z: BELT_Z, w: 0, d: 0.6, h: 0.52 });
      extra = (
        <>
          {lights}
          <polygon points={door.right} className="f-door" />
        </>
      );
    } else if (f.key === "api") {
      sig = [...sent].sort().join();
      const yF = API.y + API.d;
      extra = (
        <>
          {[0.55, 0.95, 1.35, 1.75].map((z) => (
            <polyline key={`rk${z}`} points={line([API.x + 0.15, yF, z], [API.x + API.w - 0.15, yF, z])} className="f-rack" />
          ))}
          {CABLES.map((_, i) => {
            const [lx, ly] = proj([API.x + 0.45 + i * 0.35, yF, 1.98]);
            return <circle key={`led${i}`} cx={lx} cy={ly} r={3} className={`f-led${sent.has(i) ? " on" : ""}`} />;
          })}
        </>
      );
    } else if (f.key === "comp") {
      sig = String(coinEls.length);
      // 柜台正面印一个“¥”
      extra = (
        <>
          <g transform={onFront(f.box, 17.42, 0.36)} className="f-sign-comp">
            <text className="f-sign" textAnchor="middle" dominantBaseline="central">
              ¥
            </text>
            <text x={11} className="f-sign-word" dominantBaseline="central">
              赔偿
            </text>
          </g>
          {coinEls}
        </>
      );
    } else if (f.key === "rework") {
      // 台子正面印一个“重做”的箭头
      sig = String(reworking);
      extra = <ReDo transform={onFront(f.box, 14.3, 0.36)} on={reworking} />;
    } else if (f.key.startsWith("person")) {
      const b = f.box;
      const [hx, hy] = proj([b.x + b.w / 2, b.y + b.d / 2, b.h + 0.25]);
      extra = <circle cx={hx} cy={hy} r={0.2 * U} fill={SKIN[f.skin][1]} stroke="rgba(17,17,17,.3)" strokeWidth={0.6} />;
    } else if (f.key.startsWith("belt")) stroke = "rgba(0,0,0,.4)";
    return { key: f.key, box: f.box, el: <SolidM key={f.key} b={f.box} skin={SKIN[f.skin]} stroke={stroke} sig={sig}>{extra}</SolidM> };
  });
  // 工单方块：穿过核对门之后按结果着色
  for (const o of plan.orders) {
    const p = posAt(o, t);
    if (!p) continue;
    const skin = t >= o.tCheck ? CUBE_SKIN[o.lane] : SKIN.cubeNew;
    const b: Box = { x: p[0] - CUBE / 2, y: p[1] - CUBE / 2, z: p[2], w: CUBE, d: CUBE, h: CUBE };
    items.push({ key: `o${o.id}`, box: b, el: <SolidM key={`o${o.id}`} b={b} skin={skin} stroke="rgba(17,17,17,.55)" /> });
  }
  // 成本柱
  const towers = TOWER.map((tw) => {
    const v = m[tw.part];
    const b: Box = { x: tw.x, y: TOWER_Y, z: 0, w: TOWER_W, d: TOWER_W, h: Math.max(0.03, v * k) };
    items.push({ key: `tw-${tw.part}`, box: b, el: <SolidM key={`tw-${tw.part}`} b={b} skin={tw.skin} stroke="rgba(17,17,17,.35)" /> });
    return { ...tw, v, b };
  });
  const drawn = isoSort(items);

  // 电缆上的调用：每次一颗，走到 Agent 时计费
  const pulses: ReactNode[] = [];
  for (let i = countUpTo(plan.calls, t); i < countUpTo(plan.calls, t + PULSE); i++) {
    const c = plan.calls[i];
    const u = 1 - (c.t - t) / PULSE;
    const [sx, sy] = proj([CABLES[c.bay % 3], CABLE_Y0 + u * (MACHINE.y - CABLE_Y0), 0.05]);
    pulses.push(<circle key={`pl${i}`} cx={sx} cy={sy} r={Math.max(2, Math.min(4.5, Math.sqrt(c.cost) * 28))} className="pulse" />);
  }
  // 花钱那一刻冒出的“+¥”：每个环节只显示最近的一笔，不叠在一起
  const latest = new Map<Part, number>();
  for (let i = countUpTo(plan.money, t - FLOAT_LIFE); i < countUpTo(plan.money, t); i++) if (FLOAT_AT[plan.money[i].part]) latest.set(plan.money[i].part, i);
  const floats: ReactNode[] = [...latest.entries()].map(([part, i]) => {
    const ev = plan.money[i];
    const u = (t - ev.t) / FLOAT_LIFE;
    const [fx, fy] = proj(FLOAT_AT[part]!);
    return (
      <text key={`fl-${part}`} x={fx} y={fy - 8 - u * 22} textAnchor="middle" className={`f-float f-float-${part}`} opacity={1 - u * u}>
        +{cny(ev.amount, { digits: 0 })}
      </text>
    );
  });

  // ---------- 标注 ----------
  const label = (key: string, at: V3, name: string, val: string, o: { dx: number; dy: number; anchor: "start" | "end" | "middle"; hot?: boolean }) => {
    const [x, y] = proj(at);
    const tx = x + o.dx;
    const ty = y + o.dy;
    const lx = tx + (o.anchor === "start" ? 4 : o.anchor === "end" ? -4 : 0);
    return (
      <g key={key} className="f-label">
        <polyline points={`${x},${y} ${tx},${ty + (o.dy < 0 ? (val ? 24 : 6) : -16)}`} />
        <circle cx={x} cy={y} r={2.2} />
        <text x={lx} y={ty} textAnchor={o.anchor}>
          <tspan className="l-name">{name}</tspan>
          {val && (
            <tspan x={lx} dy={18} className={`l-val${o.hot ? " l-hot" : ""}`}>
              {val}
            </tspan>
          )}
        </text>
      </g>
    );
  };
  const laneN = m.lane;
  const towerTop = (b: Box): V3 => [b.x + b.w / 2, b.y + b.d / 2, b.h];
  const okBin = binBox("ok");

  return (
    <section className="sec sec-factory" id="map" aria-labelledby="map-title">
      <SecHead
        id="map"
        tags={
          <>
            <Tag kind="real">50 单、每次调用为实测</Tag>
            <Tag kind="assume">人工、返工、赔偿为假设单价</Tag>
          </>
        }
        lead={
          <>
            一个模型处理的 50 个客户工单，从左边依次进入客服 Agent。Agent 每调用一次模型 API，就按 token 计一次费；办完后按结果分成三路：办对的直接办结，转人工的由坐席接手，办错的要返工并赔偿客户。
            <b>后排四根柱子实时累计四项成本，</b>除以最终办结的单数，就是每成功完成一单的成本。
          </>
        }
      />

      <div className="f-bar">
        <div className="tabs" role="tablist" aria-label="切换模型">
          {summary.models.map((mm) => (
            <button key={mm.run} role="tab" aria-selected={mm.run === run} className={mm.run === run ? "on" : ""} onClick={() => switchRun(mm.run)}>
              {mm.name}
            </button>
          ))}
        </div>
        <div className="f-ctrl">
          <button className="btn-line small" onClick={() => (ended ? replay() : setPlaying(!playing))} aria-label={playing ? "暂停" : ended ? "重播" : "播放"}>
            {playing ? "❚❚ 暂停" : ended ? "↺ 重播" : "▶ 播放"}
          </button>
          <input
            type="range"
            min={0}
            max={plan.T}
            step={0.01}
            value={t}
            aria-label="时间"
            onChange={(e) => {
              setPlaying(false);
              const v = Number(e.target.value);
              setClock(v >= plan.T - 0.02 ? plan.T : v);
            }}
          />
          <div className="f-speed" role="group" aria-label="播放速度">
            {[1, 2, 4].map((s) => (
              <button key={s} className={speed === s ? "on" : ""} onClick={() => setSpeed(s)}>
                {s}×
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 结算条：和成本柱同步 */}
      <div className="f-hud">
        {TOWER.map((tw, i) => (
          <Fragment key={tw.part}>
            {i > 0 && <span className="op">＋</span>}
            <div className={`hud-m hud-${tw.part}`}>
              <span>
                <i />
                {tw.label}
              </span>
              <b className="num">{money(tw.part, m[tw.part])}</b>
            </div>
          </Fragment>
        ))}
        <span className="op">÷</span>
        <div className="hud-m hud-done">
          <span>已办结</span>
          <b className="num">{m.done} 单</b>
        </div>
        <span className="op">＝</span>
        <div className={`hud-key${ended ? " final" : ""}`}>
          <span>每成功完成一单</span>
          {ended ? (
            <b className={`num${perDone !== null && perDone > human ? " hot" : ""}`}>{cny(perDone, { digits: 2 })}</b>
          ) : (
            <b className="num pending">结算中…</b>
          )}
          <small>纯人工办一单 {cny(human, { digits: 0 })}</small>
        </div>
      </div>

      <div className="f-stage" ref={stageRef}>
        <svg className={`f-svg${zoomed ? " zoomed" : ""}`} viewBox={cam.map((n) => n.toFixed(2)).join(" ")} role="img" aria-label={`${model.name} 处理 50 单的全过程演示：模型费 ${cny(m.fee, { digits: 2 })}，人工接手 ${cny(m.handoff, { digits: 0 })}，返工 ${cny(m.rework, { digits: 0 })}，赔偿 ${cny(m.comp, { digits: 0 })}`}>
          {ground.g}
          <g className="pulses">{pulses}</g>
          {drawn.map((it) => it.el)}

          {/* 可点的环节 */}
          {STATIONS.map((st) => {
            const [x0, y0, x1, y1, zt] = st.area;
            const f = faces({ x: x0, y: y0, z: 0, w: x1 - x0, d: y1 - y0, h: zt });
            return (
              <g
                key={`hit-${st.id}`}
                className={`f-hit${focus === st.id ? " on" : ""}`}
                role="button"
                tabIndex={0}
                aria-label={`放大看${st.name}`}
                onClick={() => setFocus(focus === st.id ? null : st.id)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setFocus(focus === st.id ? null : st.id))}
              >
                <polygon points={f.top} />
                <polygon points={f.left} />
                <polygon points={f.right} />
              </g>
            );
          })}

          <g className="floats">{floats}</g>

          {/* 柱顶读数 */}
          {towers.map((tw) => {
            const [x, y] = proj(towerTop(tw.b));
            return (
              <g key={`tl-${tw.part}`} className={`t-label t-${tw.part}`}>
                <text x={x} y={y - 54} textAnchor="middle" className="t-name">
                  {tw.label}
                </text>
                <text x={x} y={y - 27} textAnchor="middle" className="t-val">
                  {money(tw.part, tw.v)}
                </text>
              </g>
            );
          })}

          {/* 环节标注 */}
          {label("in", [TRAY.x + 1.45, TRAY.y, PALLET_Z], "客户工单", `待处理 ${50 - m.started} 单`, { dx: -20, dy: -64, anchor: "end" })}
          {label("api", [API.x, API.y + API.d, 1.2], "模型 API · 按 token 计费", `${int(m.calls)} 次调用 · ${cny(m.fee, { digits: 2 })}`, { dx: -30, dy: -30, anchor: "end" })}
          {label("agent", [7, 1.3, 0.9], "客服 Agent", `正在处理 ${inside.length} 单`, { dx: -40, dy: 70, anchor: "end" })}
          {label("gate", [X.gate, 0.65, 1.0], "按办理结果分流", "", { dx: -64, dy: 76, anchor: "end" })}
          {label("ok", [18.2, LANE_Y.ok - 0.36, BELT_Z], "办对，直接办结", `${laneN.ok} 单`, { dx: 33, dy: -53, anchor: "middle" })}
          {label("human", [15.7, -1.35, 0.5], `人工接手 · ${cny(P.handoff_cost, { digits: 0 })}/单`, `已接手 ${paid.handoff} 单`, { dx: 60, dy: -118, anchor: "end" })}
          {label("wrong", [12.95, LANE_Y.wrong + 0.42, BELT_Z], "办错，返工并赔偿", `${laneN.wrong} 单`, { dx: -30, dy: 52, anchor: "end", hot: true })}
          {label("rework", [15.78, 3.25, 0.2], `返工 · ${cny(P.rework_cost, { digits: 0 })}/单`, `已返工 ${paid.rework} 单`, { dx: -8, dy: 72, anchor: "end" })}
          {label("comp", [18.86, 3.3, 0.2], `赔偿 · ${cny(P.compensation, { digits: 0 })}/单`, `已赔付 ${paid.comp} 单`, { dx: -12, dy: 92, anchor: "end" })}
          {label("out", [okBin.x + okBin.w, okBin.y + 0.2, PALLET_Z], "已办结", `${m.done} / 50 单`, { dx: 34, dy: 26, anchor: "start" })}
        </svg>
        {narrow && (
          <div className="f-chips" role="group" aria-label="放大看一个环节">
            {STATIONS.map((st) => (
              <button key={st.id} className={focus === st.id ? "on" : ""} aria-pressed={focus === st.id} onClick={() => setFocus(focus === st.id ? null : st.id)}>
                {st.name}
              </button>
            ))}
          </div>
        )}
        {focus && (
          <aside className="f-card" aria-live="polite">
            <div className="fc-head">
              <span className="fc-kicker">局部 · {model.name}</span>
              <button className="fc-close" onClick={() => setFocus(null)} aria-label="回到全景">
                回到全景 ✕
              </button>
            </div>
            <StationCard id={focus} plan={plan} map={maps[run]} model={model} t={t} P={P} onTask={(id) => open(taskDrawer(run, model.name, id))} onAssume={() => open(assumptionsDrawer(summary))} />
          </aside>
        )}
        {!focus && <p className="f-hint">{narrow ? "点上面的环节，放大看明细" : "点任一环节或成本柱，放大看明细"}</p>}
      </div>

      <Scope id="map" />
    </section>
  );
}

const KIND_NAME: Record<string, string> = { r: "查询（订单、航班等）", t: "回复客户", w: "修改订单", h: "转人工", e: "其他" };

/** 放大后右侧的明细：这个环节此刻在做什么、整批花了多少、数字从哪来 */
function StationCard({ id, plan, map, model, t, P, onTask, onAssume }: { id: StationId; plan: Plan; map: CallMap; model: Summary["models"][number]; t: number; P: Params; onTask: (id: string) => void; onAssume: () => void }) {
  const byId = new Map(map.tasks.map((x) => [x.id, x]));
  const purpose = (oid: string) => byId.get(oid)?.p ?? "";
  const m = meters(plan, t);
  const chips = (ids: string[]) => (
    <div className="fc-chips">
      {ids.map((oid) => (
        <button key={oid} onClick={() => onTask(oid)} title={purpose(oid)}>
          {oid}
        </button>
      ))}
    </div>
  );
  const list = (ids: string[], note?: (oid: string) => string) => (
    <ul className="fc-list">
      {ids.map((oid) => (
        <li key={oid}>
          <button onClick={() => onTask(oid)}>
            <b>第 {oid} 单</b>
            <span>{purpose(oid)}</span>
            {note && <em>{note(oid)}</em>}
          </button>
        </li>
      ))}
    </ul>
  );

  if (id === "intake") {
    const waiting = plan.orders.filter((o) => t < o.tStart);
    return (
      <>
        <h3>待处理工单：{plan.orders.length} 位客户的请求</h3>
        <p>取自公开评测集 τ-bench 的航空客服任务（中文版）。每单是一位客户要办的一件事：改签、退订、加行李、查询等。客户一方由模型扮演，按任务脚本提要求。</p>
        <p className="fc-stat">
          还没开始处理 <b className="num">{waiting.length}</b> 单
        </p>
        {waiting.length > 0 && list(waiting.slice(0, 6).map((o) => o.id))}
        <Tag kind="real">任务与对话为实测</Tag>
      </>
    );
  }
  if (id === "api") {
    const kinds = new Map<string, { n: number; cost: number }>();
    for (const task of map.tasks)
      for (const [, cost, kind] of task.c) {
        const kk = kinds.get(kind) ?? { n: 0, cost: 0 };
        kk.n += 1;
        kk.cost += cost * P.discount;
        kinds.set(kind, kk);
      }
    const all = plan.calls.length;
    const fee = plan.calls.reduce((a, c) => a + c.cost, 0);
    const total = meters(plan, plan.T).total;
    return (
      <>
        <h3>模型 API：按 token 计费</h3>
        <p>客服 Agent 每想一步、每查一次系统、每回客户一句话，都是一次模型调用，按输入和输出的 token 计费。这就是平台账单上的那部分钱。</p>
        <p className="fc-stat">
          已调用 <b className="num">{int(m.calls)}</b> / {int(all)} 次 · <b className="num">{cny(m.fee, { digits: 2 })}</b>
        </p>
        <table className="fc-table">
          <thead>
            <tr>
              <th>这一批的调用</th>
              <th className="r">次数</th>
              <th className="r">实付</th>
            </tr>
          </thead>
          <tbody>
            {[...kinds.entries()]
              .sort((a, b) => b[1].n - a[1].n)
              .map(([kk, v]) => (
                <tr key={kk}>
                  <td>{KIND_NAME[kk] ?? kk}</td>
                  <td className="r num">{int(v.n)}</td>
                  <td className="r num">{cny(v.cost, { digits: 2 })}</td>
                </tr>
              ))}
          </tbody>
          <tfoot>
            <tr>
              <td>合计</td>
              <td className="r num">{int(all)}</td>
              <td className="r num">{cny(fee, { digits: 2 })}</td>
            </tr>
          </tfoot>
        </table>
        <p className="fc-note">
          按公开价目表，未命中缓存、命中缓存、输出三档分别计价；本批输入 token 的缓存命中率 {(model.cache_hit_rate * 100).toFixed(0)}%。没办成的单，调用照样计费。整批模型费占综合成本的 {((fee / total) * 100).toFixed(1)}%。
        </p>
        <Tag kind="real">调用与金额为实测，已与平台账单核对</Tag>
      </>
    );
  }
  if (id === "agent") {
    const inside = plan.orders.filter((o) => t >= o.tIn && t < o.tOut);
    const callsDone = (oid: string) => plan.calls.filter((c) => c.oid === oid && c.t <= t).length;
    return (
      <>
        <h3>客服 Agent：正在处理 {inside.length} 单</h3>
        <p>顶上的格子示意正在处理的会话（演示用，不代表实测的并发数）：有单在办时变浅，调用模型的那一下变白；橙色是办错的单里那次修改订单的调用。办完的单穿过核对门，按办理结果分流。</p>
        {inside.length > 0 ? list(inside.map((o) => o.id), (oid) => `第 ${callsDone(oid)} / ${byId.get(oid)?.c.length ?? 0} 次调用`) : <p className="fc-stat">{t >= plan.T - 1e-6 ? "这一批已处理完。" : "等待工单进来。"}</p>}
        <p className="fc-note">
          平均每单调用 {model.calls_per_task.toFixed(1)} 次；单次调用耗时中位数 {(model.latency_p50_ms / 1000).toFixed(1)} 秒，演示里的快慢是压缩过的。分流用的是评测的判定结果；上线后对应质检抽查和客诉回流。
        </p>
      </>
    );
  }
  if (id === "human") {
    const passed = plan.orders.filter((o) => o.lane === "human" && t >= o.tCheck);
    const planned = passed.filter((o) => o.o === "correct_handoff");
    const failed = passed.filter((o) => o.o !== "correct_handoff");
    return (
      <>
        <h3>人工坐席：{passed.length} 单 × {cny(P.handoff_cost, { digits: 0 })}</h3>
        <p>转到人工的单，由坐席从头接手办完，每单按 {cny(P.handoff_cost, { digits: 0 })} 计。</p>
        <p className="fc-stat">
          按规则该转人工 <b className="num">{planned.length}</b> 单 · Agent 没办成转人工 <b className="num">{failed.length}</b> 单
        </p>
        {chips(passed.map((o) => o.id))}
        <More onClick={onAssume}>{cny(P.handoff_cost, { digits: 0 })} 的依据</More>
        <Tag kind="assume">单价为假设</Tag>
      </>
    );
  }
  if (id === "wrong") {
    const passed = plan.orders.filter((o) => o.lane === "wrong" && t >= o.tCheck);
    const noWrite = passed.filter((o) => (byId.get(o.id)?.x.length ?? 1) === 0);
    return (
      <>
        <h3>返工与赔偿：{passed.length} 单 × {cny(P.rework_cost + P.compensation, { digits: 0 })}</h3>
        <p>
          “{OUTCOME.wrong_action}”：Agent 改了订单并告诉客户已办好，但改错了。事后由人工返工（{cny(P.rework_cost, { digits: 0 })}），并赔偿客户（{cny(P.compensation, { digits: 0 })}）。
        </p>
        <p className="fc-stat">
          不该改单却改了 <b className="num">{noWrite.length}</b> 单 · 改了但内容有误 <b className="num">{passed.length - noWrite.length}</b> 单
        </p>
        {list(passed.map((o) => o.id))}
        <More onClick={onAssume}>返工和赔偿单价的依据</More>
        <Tag kind="assume">单价为假设</Tag>
      </>
    );
  }
  if (id === "out") {
    const done = plan.orders.filter((o) => t >= o.tDone);
    const n = (l: Lane) => done.filter((o) => o.lane === l).length;
    return (
      <>
        <h3>办结：{done.length} / {plan.orders.length} 单</h3>
        <div className="fc-mix">
          <span className="mx-ok">Agent 直接办对 {n("ok")}</span>
          <span className="mx-human">人工接手办完 {n("human")}</span>
          <span className="mx-wrong">办错后补救 {n("wrong")}</span>
        </div>
        <p>
          三路各进各的办结区。三种都算办成，花的钱差很多：直接办对的只花模型费；人工接手的另加 {cny(P.handoff_cost, { digits: 0 })}；办错的另加返工 {cny(P.rework_cost, { digits: 0 })} 和赔偿 {cny(P.compensation, { digits: 0 })}。
        </p>
        <p className="fc-note">“人工兜底后全部办成”是假设。若有单子最终没办成，分母变小，每单成本会更高（第 04 节给算例）。</p>
        <Tag kind="assume">全部办成为假设</Tag>
      </>
    );
  }
  // towers
  const end = meters(plan, plan.T);
  const rows: [Part, string][] = [
    ["fee", "模型费"],
    ["handoff", "人工接手"],
    ["rework", "返工"],
    ["comp", "赔偿"],
  ];
  return (
    <>
      <h3>四项成本：各花了多少</h3>
      <p>四根柱子用同一把尺：柱高 = 金额。换模型重跑，高低可以直接比。</p>
      <table className="fc-table">
        <thead>
          <tr>
            <th>环节</th>
            <th className="r">此刻</th>
            <th className="r">整批</th>
            <th className="r">占比</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([kk, lab]) => (
            <tr key={kk}>
              <td>{lab}</td>
              <td className="r num">{cny(m[kk], { digits: kk === "fee" ? 2 : 0 })}</td>
              <td className="r num">{cny(end[kk], { digits: kk === "fee" ? 2 : 0 })}</td>
              <td className="r num">{((end[kk] / end.total) * 100).toFixed(1)}%</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>合计</td>
            <td className="r num">{cny(m.total, { digits: 2 })}</td>
            <td className="r num">{cny(end.total, { digits: 2 })}</td>
            <td className="r num">100%</td>
          </tr>
        </tfoot>
      </table>
      <p className="fc-stat">
        {cny(end.total, { digits: 2 })} ÷ {plan.orders.length} 单 = 每成功完成一单 <b className="num">{cny(end.total / plan.orders.length, { digits: 2 })}</b>
      </p>
      <p className="fc-note">模型费按实测；人工接手、返工、赔偿按假设单价，换成贵司自己的数，柱子会跟着变。</p>
    </>
  );
}
