import { useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { cny, pct } from "../lib/format";
import type { ModelSummary, Summary } from "../lib/types";
import { Tag } from "./ui";
import { Icon } from "./icons";

/** 第 01 节的开场：镜头先对准账单上每单的模型费，再往后拉，拉出它在“每成功完成一单”的成本里占多大。
 *  面积按金额画，三个模型同一把尺；只有一个时钟 t，减少动效、打印时直接给终态。 */

export const HERO = "air-zh-v32";
const W = 640;
const H = 404;
const BASE = H - 104; // 方块的底边
const GAP = 34;
const T_HOLD = 0.9; // 先停在账单这一格
const T_ZOOM1 = 2.4; // 拉到这一个模型的整块
const T_ZOOM2 = 3.3; // 拉到三个模型
const T_END = 3.9;

type Part = "fee" | "handoff" | "rework" | "comp";
interface Block {
  m: ModelSummary;
  x: number;
  L: number; // 边长
  f: number; // 账单那一格的边长
  strips: { part: Exclude<Part, "fee">; x: number; w: number }[];
  per: number;
  fee: number;
}

const ease = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
const clamp01 = (u: number) => Math.max(0, Math.min(1, u));
type Rect = [number, number, number, number]; // x, y, w, h

function lerpRect(a: Rect, b: Rect, u: number): Rect {
  // 宽度按对数插值，镜头拉远的速度看起来是均匀的
  const w = Math.exp(Math.log(a[2]) + (Math.log(b[2]) - Math.log(a[2])) * u);
  const h = (w * H) / W;
  const cx = a[0] + a[2] / 2 + (b[0] + b[2] / 2 - (a[0] + a[2] / 2)) * u;
  const cy = a[1] + a[3] / 2 + (b[1] + b[3] / 2 - (a[1] + a[3] / 2)) * u;
  return [cx - w / 2, cy - h / 2, w, h];
}
const frame = (cx: number, cy: number, w: number): Rect => [cx - w / 2, cy - (w * H) / W / 2, w, (w * H) / W];

export function Hero({ summary }: { summary: Summary }) {
  const reduced = useReducedMotion();
  const human = summary.params.human_baseline.value;
  const ms = [...summary.models].sort((a, b) => a.ladder.paid_per_task - b.ladder.paid_per_task);

  const blocks: Block[] = useMemo(() => {
    const per = (m: ModelSummary) => m.breakdown.per_done!;
    const sumRoot = ms.reduce((a, m) => a + Math.sqrt(per(m)), 0);
    const K = Math.min((W - 24 - GAP * (ms.length - 1)) / sumRoot, (BASE - 40) / Math.sqrt(Math.max(...ms.map(per))));
    let x = 12;
    return ms.map((m) => {
      const b = m.breakdown;
      const n = m.n;
      const v = { fee: (b.model_on_success + b.model_on_failure) / n, handoff: (b.handoff_planned + b.handoff_failure) / n, rework: b.rework / n, comp: b.compensation / n };
      const total = per(m);
      const L = K * Math.sqrt(total);
      // 竖条：账单那一格嵌在第一条的左上角，各条面积 = 金额
      const w1 = ((v.fee + v.handoff) / total) * L;
      const w2 = (v.rework / total) * L;
      const w3 = (v.comp / total) * L;
      const blk: Block = {
        m,
        x,
        L,
        f: K * Math.sqrt(v.fee),
        strips: [
          { part: "handoff", x, w: w1 },
          { part: "rework", x: x + w1, w: w2 },
          { part: "comp", x: x + w1 + w2, w: w3 },
        ],
        per: total,
        fee: v.fee,
      };
      x += L + GAP;
      return blk;
    });
  }, [summary]); // eslint-disable-line react-hooks/exhaustive-deps
  const K = blocks[0].L / Math.sqrt(blocks[0].per);
  const Lh = K * Math.sqrt(human);
  const hero = blocks.find((b) => b.m.run === HERO) ?? blocks[0];
  const ratio = hero.per / hero.fee;
  const shares = summary.models.map((m) => (m.breakdown.model_on_success + m.breakdown.model_on_failure) / m.breakdown.total);
  const best = blocks.reduce((a, b) => (b.per < a.per ? b : a));

  // ---------- 时钟 ----------
  const [t, setT] = useState(reduced ? T_END : 0);
  const [run, setRun] = useState(0);
  const raf = useRef(0);
  useEffect(() => {
    if (reduced) {
      setT(T_END);
      return;
    }
    setT(0);
    let start = 0;
    const loop = (now: number) => {
      if (!start) start = now;
      const v = Math.min(T_END, (now - start) / 1000);
      setT(v);
      if (v < T_END) raf.current = requestAnimationFrame(loop);
    };
    const id = window.setTimeout(() => (raf.current = requestAnimationFrame(loop)), 350);
    const onPrint = () => setT(T_END);
    window.addEventListener("beforeprint", onPrint);
    return () => {
      clearTimeout(id);
      cancelAnimationFrame(raf.current);
      window.removeEventListener("beforeprint", onPrint);
    };
  }, [run, reduced]);

  const u1 = ease(clamp01((t - T_HOLD) / (T_ZOOM1 - T_HOLD)));
  const u2 = ease(clamp01((t - T_ZOOM1) / (T_ZOOM2 - T_ZOOM1)));
  const late = clamp01((t - T_ZOOM2 + 0.2) / (T_END - T_ZOOM2 + 0.2));
  const fy = BASE - hero.L;
  const start = frame(hero.x + hero.f / 2, fy + hero.f / 2, hero.f / 0.5);
  const mid = frame(hero.x + hero.L / 2, BASE - hero.L / 2 + 10, Math.max(hero.L * 1.55, ((hero.L + 60) * W) / H));
  const end: Rect = [0, 0, W, H];
  const cam = u2 > 0 ? lerpRect(mid, end, u2) : lerpRect(start, mid, u1);
  const zoom = W / cam[2]; // 画面放大倍数，线宽和字号要除掉它

  const shown = u1 <= 0 ? hero.fee : Math.exp(Math.log(hero.fee) + (Math.log(hero.per) - Math.log(hero.fee)) * u1);
  const phase = u1 <= 0.001 ? "bill" : u1 < 0.999 ? "zoom" : "answer";

  return (
    <div className="hero">
      <svg className="hero-route" viewBox="0 0 560 210" aria-hidden="true">
        <path d="M24 178 C 170 40, 380 22, 520 70" />
        <circle cx="24" cy="178" r="5" />
        <circle cx="520" cy="70" r="5" />
        <path className="hr-plane" transform="translate(372 33) rotate(4) scale(1.6) translate(-12 -12)" d="M21.5 12c0-.8-.7-1.4-1.5-1.4h-5.2L10.2 3H8.4l2.3 7.6H5.6L4 8.4H2.7l1 3.6-1 3.6H4l1.6-2.2h5.1l-2.3 7.6h1.8l4.6-7.6H20c.8 0 1.5-.6 1.5-1.4z" />
      </svg>
      <div className="hero-text">
        <div className="hero-eyebrow">
          <span className="hero-scene">
            <Icon name="plane" size={15} />
            航空公司售后客服 Agent
          </span>
          <span>在硅基流动上实测 3 个模型 × 各 50 个任务</span>
          <span>与平台账单逐行核对</span>
        </div>
        <h1 id="answer-title" className="hero-title">
          每成功完成一单业务，
          <br />
          到底花了多少钱？
        </h1>

        <div className="hero-answer" aria-live="off">
          <span className="ha-label">{phase === "bill" ? `账单上，${hero.m.name} 每单的模型费` : `算上人工接手、返工和赔偿，每成功完成一单`}</span>
          <b className={`num ha-num${phase === "bill" ? "" : " hot"}`}>{cny(shown, { digits: shown < 1 ? 3 : 2 })}</b>
          <span className="ha-ratio" style={{ opacity: phase === "answer" ? 1 : 0 }}>
            是账单上每单模型费的 <b className="num">{ratio.toFixed(0)}</b> 倍
          </span>
        </div>

        <p className="hero-lead" style={{ opacity: late }}>
          3 个模型里，账单上的模型费只占综合成本的 <b>{pct(Math.min(...shares), 1)}–{pct(Math.max(...shares), 1)}</b>，钱主要花在办错之后的返工和赔偿上。单价最高的 {best.m.name}，综合成本反而最低（{cny(best.per, { digits: 2 })}），也是三者中唯一低于纯人工 {cny(human, { digits: 0 })} 的。
        </p>
        <div className="hero-tags" style={{ opacity: late }}>
          <Tag kind="real">模型费、办理结果为实测</Tag>
          <Tag kind="assume">人工接手、返工、赔偿为假设单价</Tag>
          <button className="btn-text" onClick={() => setRun((r) => r + 1)} disabled={t < T_END}>
            ↺ 再看一遍
          </button>
        </div>
      </div>

      <figure className="hero-fig" aria-label={`面积按金额画：${blocks.map((b) => `${b.m.name} 账单每单 ${cny(b.fee, { digits: 3 })}，每成功完成一单 ${cny(b.per, { digits: 2 })}`).join("；")}；纯人工办一单 ${cny(human, { digits: 0 })}`}>
        <svg viewBox={cam.map((n) => n.toFixed(3)).join(" ")} className="hero-svg" aria-hidden>
          {blocks.map((b) => {
            const y = BASE - b.L;
            const gap = 1.5 / zoom;
            return (
              <g key={b.m.run} className="hb">
                {b.strips.map((s) => (
                  <rect key={s.part} x={s.x + gap / 2} y={y} width={Math.max(0, s.w - gap)} height={b.L} className={`hs hs-${s.part}`} style={{ opacity: b === hero ? clamp01(u1 * 4) : clamp01(u2 * 2.5) }} />
                ))}
                <rect x={b.x + gap / 2} y={y} width={b.f} height={b.f} className="hs hs-fee" style={{ opacity: b === hero ? 1 : clamp01(u2 * 2.5) }} />
                {/* 纯人工办一单的面积，虚线框 */}
                <rect x={b.x} y={BASE - Lh} width={Lh} height={Lh} className="hh" strokeWidth={1.6 / zoom} strokeDasharray={`${5 / zoom} ${4 / zoom}`} style={{ opacity: late }} />
              </g>
            );
          })}
          {/* 终态的文字：只在拉远之后出现，字号按画面倍数还原 */}
          {u2 > 0.6 &&
            blocks.map((b) => {
              const y = BASE - b.L;
              const top = Math.min(y, BASE - Lh);
              return (
                <g key={`l-${b.m.run}`} style={{ opacity: late }} className="hl-g">
                  <line x1={b.x + b.f / 2} y1={y + b.f / 2} x2={b.x + b.f / 2} y2={top - 14} className="hl-lead" />
                  <text x={b.x} y={top - 20} className="hl-bill">
                    账单 {cny(b.fee, { digits: 3 })}
                    <tspan className="hl-share"> · 占 {pct(b.fee / b.per, 1)}</tspan>
                  </text>
                  <text x={b.x} y={BASE + 26} className="hl-name">
                    {b.m.name}
                  </text>
                  <text x={b.x} y={BASE + 62} className={`hl-per${b.per > human ? " hot" : ""}`}>
                    {cny(b.per, { digits: 2 })}
                  </text>
                  <text x={b.x} y={BASE + 82} className={`hl-sub${b.per < human ? " good" : ""}`}>
                    {b.per < human ? `比纯人工省 ${cny(human - b.per, { digits: 2 })}` : `比纯人工多 ${cny(b.per - human, { digits: 2 })}`}
                  </text>
                </g>
              );
            })}
        </svg>

        {/* 开场时压在账单那一格上的字 */}
        <div className="hero-bill" style={{ opacity: 1 - clamp01(u1 * 8) }} aria-hidden>
          <span>账单上，每单的模型费</span>
          <b className="num">{cny(hero.fee, { digits: 3 })}</b>
          <em>{hero.m.name} · 实测</em>
        </div>

        <figcaption className="hero-legend" style={{ opacity: late }}>
          <span>
            <i className="seg-fee" />
            模型费（账单）
          </span>
          <span>
            <i className="seg-handoff" />
            人工接手
          </span>
          <span>
            <i className="seg-rework" />
            返工
          </span>
          <span>
            <i className="seg-comp" />
            赔偿
          </span>
          <span>
            <i className="human" />
            纯人工办一单 {cny(human, { digits: 0 })}
          </span>
          <span className="dim">面积按金额画，三个模型同一比例</span>
        </figcaption>
      </figure>
    </div>
  );
}
