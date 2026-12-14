import { useMemo, useState, type ReactNode } from "react";
import { cpst, cpstCurve, roi } from "../lib/calc";
import { cny, pct, signedPct } from "../lib/format";
import { linear, niceTicks } from "../lib/scale";
import { modelStyle } from "../lib/theme";
import type { ModelSummary, Month, MonthDay, Params } from "../lib/types";
import { useWidth } from "../lib/useWidth";
import { Tip, TipRow } from "./parts";

/** 成功率—成本线：同一个模型，成功率每掉一点，办成一单的全成本涨多少 */
export function BreakevenChart({ models, params }: { models: ModelSummary[]; params: Params }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const height = width < 620 ? 300 : 360;
  const m = { top: 16, right: 20, bottom: 40, left: 52 };
  const sMin = 0.3;

  const series = useMemo(
    () =>
      models.map((model) => {
        const b = cpst(model.rows, params);
        return { model, f: cpstCurve(model.rows, params), point: b.per_done, style: modelStyle(model.run) };
      }),
    [models, params],
  );

  const observedMax = Math.max(params.human_baseline, ...series.map((s) => s.point ?? 0));
  const yMax = Math.max(observedMax * 1.35, params.human_baseline * 2, 1);
  const ticks = niceTicks(yMax, 5);
  const yTop = ticks[ticks.length - 1];
  const x = linear(sMin, 1, m.left, width - m.right);
  const y = linear(0, yTop, height - m.bottom, m.top);
  const steps = 70;

  const path = (f: (s: number) => number) => {
    const pts: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const s = sMin + ((1 - sMin) * i) / steps;
      const v = f(s);
      if (v > yTop) continue; // 超出画幅的部分不画，免得线贴着上边跑
      pts.push(`${pts.length ? "L" : "M"}${x(s).toFixed(1)},${y(v).toFixed(1)}`);
    }
    return pts.join("");
  };

  const onMove = (clientX: number, target: SVGSVGElement) => {
    const rect = target.getBoundingClientRect();
    const s = sMin + ((clientX - rect.left - m.left) / (width - m.left - m.right)) * (1 - sMin);
    setHover(Math.min(1, Math.max(sMin, s)));
  };

  // 实测点的名字标注：按高度排开，避免叠在一起
  const labels = series
    .filter((s) => s.point !== null && s.point <= yTop)
    .map((s) => ({ s, px: x(s.model.success_rate), py: y(s.point as number) }))
    .sort((a, b) => a.py - b.py);
  for (let i = 1; i < labels.length; i++) {
    if (labels[i].py - labels[i - 1].py < 16 && Math.abs(labels[i].px - labels[i - 1].px) < 120) labels[i].py = labels[i - 1].py + 16;
  }

  return (
    <div className="chart-wrap" ref={ref}>
      <div className="legend" aria-hidden="true">
        {series.map((s) => (
          <span key={s.model.run}>
            <i className="line" style={{ borderTopColor: s.style.color, borderTopStyle: s.style.dash ? "dashed" : "solid" }} />
            {s.model.name}
          </span>
        ))}
        <span>
          <i className="line" style={{ borderTopColor: "#16181b", borderTopStyle: "dotted" }} />
          纯人工
        </span>
        <span>● 实测点，横线是成功率的 95% 区间</span>
      </div>
      <svg
        className="chart"
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        height={height}
        role="img"
        aria-label="办成一单的全成本随成功率变化"
        onMouseMove={(e) => onMove(e.clientX, e.currentTarget)}
        onMouseLeave={() => setHover(null)}
        onTouchStart={(e) => onMove(e.touches[0].clientX, e.currentTarget)}
        onTouchMove={(e) => onMove(e.touches[0].clientX, e.currentTarget)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={m.left} x2={width - m.right} y1={y(t)} y2={y(t)} />
            <text x={m.left - 8} y={y(t) + 4} textAnchor="end">
              {cny(t, { digits: 0 })}
            </text>
          </g>
        ))}
        {[0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map((s) => (
          <text key={s} x={x(s)} y={height - m.bottom + 18} textAnchor="middle">
            {pct(s)}
          </text>
        ))}
        <text x={(m.left + width - m.right) / 2} y={height - 4} textAnchor="middle">
          Agent 成功率
        </text>
        <line className="axis-line" x1={m.left} x2={width - m.right} y1={y(0)} y2={y(0)} />

        <line x1={m.left} x2={width - m.right} y1={y(params.human_baseline)} y2={y(params.human_baseline)} stroke="#16181b" strokeWidth={1} strokeDasharray="1 4" strokeLinecap="round" />

        {series.map((s) => (
          <path key={s.model.run} d={path(s.f)} fill="none" stroke={s.style.color} strokeWidth={2} strokeDasharray={s.style.dash} strokeLinejoin="round" strokeLinecap="round" />
        ))}

        {series.map((s) =>
          s.point === null || s.point > yTop ? null : (
            <g key={s.model.run}>
              <line x1={x(Math.max(sMin, s.model.success_ci[0]))} x2={x(s.model.success_ci[1])} y1={y(s.point)} y2={y(s.point)} stroke={s.style.color} strokeWidth={2} />
              <circle cx={x(s.model.success_rate)} cy={y(s.point)} r={5.5} fill={s.style.color} stroke="#fff" strokeWidth={2} />
            </g>
          ),
        )}
        {labels.map(({ s, px, py }) => (
          <text key={s.model.run} className="lbl" x={px > width - 150 ? px - 10 : px + 10} y={py - 9} textAnchor={px > width - 150 ? "end" : "start"} style={{ fontSize: 12, fontWeight: 500, paintOrder: "stroke", stroke: "#fff", strokeWidth: 3 }}>
            {s.model.name} {cny(s.point)}
          </text>
        ))}

        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={m.top} y2={y(0)} stroke="#16181b" strokeWidth={1} />}
      </svg>
      <Tip
        width={width}
        tip={
          hover === null
            ? null
            : {
                x: x(hover),
                y: m.top + 24,
                content: (
                  <>
                    <div className="tip-title">成功率 {pct(hover)} 时</div>
                    {series.map((s) => (
                      <TipRow key={s.model.run} color={s.style.color} label={s.model.name} value={cny(s.f(hover))} />
                    ))}
                    <TipRow label="纯人工" value={cny(params.human_baseline)} />
                  </>
                ),
              }
        }
      />
    </div>
  );
}

interface Panel {
  key: string;
  title: string;
  height: number;
  max: number;
  fmt: (v: number) => string;
  lines: { get: (d: MonthDay) => number | null; color: string; width: number; dash?: string; label: string }[];
}

/** 一个月的线上看板：三张小图共用横轴和十字线 */
export function MonthCharts({ month, nameOf, baseline }: { month: Month; nameOf: (model: string) => string; baseline: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const days = month.days;
  const m = { left: 52, right: 16 };
  const x = linear(1, days.length, m.left, width - m.right);
  const firstOpen = days.find((d) => !d.settled)?.day ?? days.length + 1;

  const panels: Panel[] = [
    {
      key: "cpst",
      title: "办成一单的全成本（元）",
      height: 200,
      max: Math.max(baseline, ...days.map((d) => d.cpst_final)) * 1.1,
      fmt: (v) => cny(v, { digits: 2 }),
      lines: [
        { get: (d) => d.cpst_first, color: "#95a0ad", width: 1.5, dash: "4 3", label: "当日初报" },
        { get: (d) => (d.settled ? null : d.cpst_final), color: "#a4311f", width: 1.5, dash: "1 4", label: "结算后的终值（仅模拟里看得到）" },
        { get: (d) => d.cpst_asof, color: "#16181b", width: 2, label: "截至月末已知" },
      ],
    },
    {
      key: "cache",
      title: "缓存命中率",
      height: 120,
      max: 1,
      fmt: (v) => pct(v),
      lines: [{ get: (d) => d.cache_hit_rate, color: "#16181b", width: 2, label: "缓存命中率" }],
    },
    {
      key: "model",
      title: "每个任务的模型费（元）",
      height: 120,
      max: Math.max(...days.map((d) => d.model_cost_per_task)) * 1.15,
      fmt: (v) => cny(v, { digits: 3 }),
      lines: [{ get: (d) => d.model_cost_per_task, color: "#16181b", width: 2, label: "每任务模型费" }],
    },
  ];

  const onMove = (clientX: number, target: Element) => {
    const rect = target.getBoundingClientRect();
    const d = Math.round(1 + ((clientX - rect.left - m.left) / (width - m.left - m.right)) * (days.length - 1));
    setHover(Math.min(days.length, Math.max(1, d)));
  };
  const hd = hover ? days[hover - 1] : null;

  const annotations = (top: number, bottom: number, withText: boolean): ReactNode => (
    <>
      <rect x={x(firstOpen) - (x(2) - x(1)) / 2} y={top} width={width - m.right - x(firstOpen) + (x(2) - x(1)) / 2} height={bottom - top} fill="#f5f6f7" />
      <rect x={x(month.incident.days[0]) - (x(2) - x(1)) / 2} y={top} width={(x(2) - x(1)) * month.incident.days.length} height={bottom - top} fill="#fdf1ee" />
      <line x1={x(month.switch.day)} x2={x(month.switch.day)} y1={top} y2={bottom} stroke="#16181b" strokeWidth={1} strokeDasharray="3 3" />
      {withText && (
        <>
          <text className="lbl" x={x(month.switch.day) + 6} y={top + 12} style={{ fontSize: 12 }}>
            第 {month.switch.day} 天换成 {nameOf(month.switch.to)}
          </text>
          <text className="lbl" x={x(month.incident.days[0]) - 6} y={top + 28} textAnchor="end" style={{ fontSize: 12 }}>
            缓存前缀被改乱 →
          </text>
          <text x={width - m.right - 4} y={bottom - 6} textAnchor="end" style={{ fontSize: 12 }}>
            最近 {month.attribution_window_days} 天未结算
          </text>
        </>
      )}
    </>
  );

  return (
    <div className="chart-wrap" ref={ref} onMouseLeave={() => setHover(null)}>
      <div className="legend" aria-hidden="true">
        {panels[0].lines
          .slice()
          .reverse()
          .map((l) => (
            <span key={l.label}>
              <i className="line" style={{ borderTopColor: l.color, borderTopStyle: l.dash ? "dashed" : "solid" }} />
              {l.label}
            </span>
          ))}
      </div>
      {panels.map((p, pi) => {
        const top = 22;
        const bottom = p.height - (pi === panels.length - 1 ? 24 : 6);
        const ticks = p.key === "cache" ? [0, 0.5, 1] : niceTicks(p.max, 3);
        const y = linear(0, ticks[ticks.length - 1], bottom, top);
        return (
          <svg
            key={p.key}
            className="chart"
            viewBox={`0 0 ${width} ${p.height}`}
            width={width}
            height={p.height}
            role="img"
            aria-label={p.title}
            onMouseMove={(e) => onMove(e.clientX, e.currentTarget)}
            onTouchStart={(e) => onMove(e.touches[0].clientX, e.currentTarget)}
            onTouchMove={(e) => onMove(e.touches[0].clientX, e.currentTarget)}
            style={{ marginTop: pi ? 8 : 0 }}
          >
            {annotations(top, bottom, pi === 0)}
            <text className="lbl" x={0} y={12} style={{ fontSize: 13, fontWeight: 500 }}>
              {p.title}
            </text>
            {ticks.map((t) => (
              <g key={t}>
                <line className="grid" x1={m.left} x2={width - m.right} y1={y(t)} y2={y(t)} />
                <text x={m.left - 8} y={y(t) + 4} textAnchor="end">
                  {p.key === "cache" ? pct(t) : t}
                </text>
              </g>
            ))}
            {p.lines.map((l) => {
              let d = "";
              let pen = false;
              for (const day of days) {
                const v = l.get(day);
                if (v === null) {
                  pen = false;
                  continue;
                }
                d += `${pen ? "L" : "M"}${x(day.day).toFixed(1)},${y(v).toFixed(1)}`;
                pen = true;
              }
              return <path key={l.label} d={d} fill="none" stroke={l.color} strokeWidth={l.width} strokeDasharray={l.dash} strokeLinejoin="round" strokeLinecap="round" />;
            })}
            {p.key === "cpst" && (
              <>
                <line x1={m.left} x2={width - m.right} y1={y(baseline)} y2={y(baseline)} stroke="#16181b" strokeWidth={1} strokeDasharray="2 3" />
                <text className="lbl" x={m.left + 6} y={y(baseline) - 6} style={{ fontSize: 12 }}>
                  纯人工 {cny(baseline, { digits: 0 })}，黑线在它下面 ROI 为正
                </text>
              </>
            )}
            {pi === panels.length - 1 &&
              days
                .filter((d) => d.day === 1 || d.day % 5 === 0)
                .map((d) => (
                  <text key={d.day} x={x(d.day)} y={p.height - 6} textAnchor={d.day === days.length ? "end" : "middle"}>
                    第 {d.day} 天
                  </text>
                ))}
            {hd && (
              <>
                <line x1={x(hd.day)} x2={x(hd.day)} y1={top} y2={bottom} stroke="#16181b" strokeWidth={1} />
                {p.lines.map((l) => {
                  const v = l.get(hd);
                  return v === null ? null : <circle key={l.label} cx={x(hd.day)} cy={y(v)} r={4} fill={l.color} stroke="#fff" strokeWidth={2} />;
                })}
              </>
            )}
          </svg>
        );
      })}
      <Tip
        width={width}
        tip={
          hd
            ? {
                x: x(hd.day),
                y: 40,
                content: (
                  <>
                    <div className="tip-title">
                      第 {hd.day} 天 · {nameOf(hd.model)}
                    </div>
                    <TipRow label="任务量" value={`${hd.volume} 单`} />
                    <TipRow label="当日初报" value={cny(hd.cpst_first, { digits: 2 })} />
                    <TipRow label="截至月末已知" value={cny(hd.cpst_asof, { digits: 2 })} />
                    <TipRow label={hd.settled ? "已结算终值" : "终值（模拟）"} value={cny(hd.cpst_final, { digits: 2 })} />
                    <TipRow label={hd.settled ? "ROI（对比纯人工）" : "ROI（按已知，未结算）"} value={signedPct(roi(hd.cpst_asof, baseline))} />
                    <TipRow label="事后暴露的失败" value={`${hd.silent_failures} 单`} />
                    <TipRow label="缓存命中率" value={pct(hd.cache_hit_rate, 1)} />
                    <TipRow label="每任务模型费" value={cny(hd.model_cost_per_task, { digits: 3 })} />
                  </>
                ),
              }
            : null
        }
      />
    </div>
  );
}
