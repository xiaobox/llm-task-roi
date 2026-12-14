import { cny, int, pct } from "../lib/format";
import { linear, niceTicks } from "../lib/scale";
import { COST_PARTS, OUTCOME_COLOR, OUTCOME_ON_DARK, OUTCOME_ORDER, modelStyle } from "../lib/theme";
import type { Breakdown, ModelSummary, Outcome } from "../lib/types";
import { useWidth } from "../lib/useWidth";
import { Tip, TipRow, useTip } from "./parts";

const GAP = 2; // 相邻色块之间留 2px 的底色

/** 办成一单的全成本由哪几块钱组成：一个模型一根横条 */
export function CompositionBars(props: { items: { model: ModelSummary; b: Breakdown }[]; baseline: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { tip, show, hide } = useTip();
  const narrow = width < 620;
  const left = narrow ? 0 : 148;
  const right = 76;
  const rowH = narrow ? 58 : 40;
  const barH = 24;
  const top = 26;
  const height = top + props.items.length * rowH + 8;
  const max = Math.max(props.baseline, ...props.items.map((i) => i.b.per_done ?? 0)) * 1.04;
  const ticks = niceTicks(max, narrow ? 3 : 5);
  const x = linear(0, ticks[ticks.length - 1], left, width - right);

  return (
    <div className="chart-wrap" ref={ref}>
      <div className="legend" aria-hidden="true">
        {COST_PARTS.map((p) => (
          <span key={p.key}>
            <i style={{ background: p.color }} />
            {p.label}
          </span>
        ))}
      </div>
      <svg className="chart" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label="三个模型办成一单的全成本构成">
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={x(t)} x2={x(t)} y1={top - 6} y2={height - 8} />
            <text x={x(t)} y={12} textAnchor="middle">
              {cny(t, { digits: 0 })}
            </text>
          </g>
        ))}
        {props.items.map(({ model, b }, i) => {
          const y0 = top + i * rowH + (narrow ? 22 : (rowH - barH) / 2);
          const n = b.n || 1;
          let cursor = left;
          const total = b.per_done;
          return (
            <g key={model.run}>
              <circle cx={narrow ? 5 : 5} cy={narrow ? top + i * rowH + 10 : y0 + barH / 2} r={5} fill={modelStyle(model.run).color} />
              <text className="lbl" x={16} y={narrow ? top + i * rowH + 14 : y0 + barH / 2 + 4} style={{ fontSize: 13, fontWeight: 500, paintOrder: "stroke", stroke: "#fff", strokeWidth: 4 }}>
                {model.name}
              </text>
              {total === null ? (
                <text x={left} y={y0 + barH / 2 + 4}>
                  没有任务记录
                </text>
              ) : (
                <>
                  {COST_PARTS.map((part) => {
                    const v = part.value(b) / n;
                    const w = x(v) - x(0);
                    const seg = (
                      <rect
                        key={part.key}
                        x={cursor}
                        y={y0}
                        width={Math.max(0, w - (w > GAP ? GAP : 0))}
                        height={barH}
                        fill={part.color}
                        tabIndex={w > 0.5 ? 0 : -1}
                        onMouseMove={(e) => show(e, tipBody(model.name, b))}
                        onMouseLeave={hide}
                        onFocus={(e) => {
                          const r = e.currentTarget.getBoundingClientRect();
                          show({ clientX: r.left + r.width / 2, clientY: r.top, currentTarget: e.currentTarget }, tipBody(model.name, b));
                        }}
                        onBlur={hide}
                      >
                        <title>{`${part.label} ${cny(v)}`}</title>
                      </rect>
                    );
                    cursor += w;
                    return seg;
                  })}
                  <text className="lbl-strong" x={cursor + 8} y={y0 + barH / 2 + 4} style={{ fontSize: 13, paintOrder: "stroke", stroke: "#fff", strokeWidth: 4 }}>
                    {cny(total)}
                  </text>
                </>
              )}
            </g>
          );
        })}
        <g>
          <line x1={x(props.baseline)} x2={x(props.baseline)} y1={top - 6} y2={height - 8} stroke="#16181b" strokeWidth={1} strokeDasharray="3 3" />
          <text className="lbl" x={x(props.baseline) + 6} y={height - 2} style={{ fontSize: 12 }}>
            纯人工 {cny(props.baseline, { digits: Number.isInteger(props.baseline) ? 0 : 2 })}
          </text>
        </g>
      </svg>
      <Tip tip={tip} width={width} />
    </div>
  );
}

function tipBody(name: string, b: Breakdown) {
  const n = b.n || 1;
  return (
    <>
      <div className="tip-title">{name} · 每办成一单</div>
      {COST_PARTS.map((p) => (
        <TipRow key={p.key} color={p.color} label={p.label} value={cny(p.value(b) / n)} />
      ))}
      <TipRow label="合计" value={cny(b.per_done)} />
    </>
  );
}

/** 50 个任务各落在哪一类结果 */
export function OutcomeBars(props: { models: ModelSummary[]; labels: Record<Outcome, string> }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { tip, show, hide } = useTip();
  const narrow = width < 620;
  const left = narrow ? 0 : 148;
  const right = 96;
  const rowH = narrow ? 58 : 40;
  const barH = 24;
  const height = props.models.length * rowH + 4;
  const present = OUTCOME_ORDER.filter((o) => props.models.some((m) => m.outcomes[o] > 0));

  return (
    <div className="chart-wrap" ref={ref}>
      <div className="legend" aria-hidden="true">
        {present.map((o) => (
          <span key={o}>
            <i style={{ background: OUTCOME_COLOR[o] }} />
            {props.labels[o]}
          </span>
        ))}
      </div>
      <svg className="chart" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label="三个模型的任务结果分布">
        {props.models.map((m, i) => {
          const y0 = i * rowH + (narrow ? 22 : (rowH - barH) / 2);
          const x = linear(0, m.n, left, width - right);
          let acc = 0;
          return (
            <g key={m.run}>
              <circle cx={5} cy={narrow ? i * rowH + 10 : y0 + barH / 2} r={5} fill={modelStyle(m.run).color} />
              <text className="lbl" x={16} y={narrow ? i * rowH + 14 : y0 + barH / 2 + 4} style={{ fontSize: 13, fontWeight: 500 }}>
                {m.name}
              </text>
              {OUTCOME_ORDER.map((o) => {
                const count = m.outcomes[o];
                if (!count) return null;
                const x0 = x(acc);
                const w = x(acc + count) - x0;
                acc += count;
                const content = (
                  <>
                    <div className="tip-title">{m.name}</div>
                    <TipRow color={OUTCOME_COLOR[o]} label={props.labels[o]} value={`${count} 个（${pct(count / m.n)}）`} />
                  </>
                );
                return (
                  <g key={o}>
                    <rect
                      x={x0}
                      y={y0}
                      width={Math.max(0, w - GAP)}
                      height={barH}
                      fill={OUTCOME_COLOR[o]}
                      tabIndex={0}
                      onMouseMove={(e) => show(e, content)}
                      onMouseLeave={hide}
                      onFocus={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        show({ clientX: r.left + r.width / 2, clientY: r.top, currentTarget: e.currentTarget }, content);
                      }}
                      onBlur={hide}
                    >
                      <title>{`${props.labels[o]} ${count}`}</title>
                    </rect>
                    {w > 22 && (
                      <text x={x0 + (w - GAP) / 2} y={y0 + barH / 2 + 4} textAnchor="middle" style={{ fill: OUTCOME_ON_DARK[o] ? "#fff" : "#16181b", fontSize: 12, fontWeight: 500, pointerEvents: "none" }}>
                        {count}
                      </text>
                    )}
                  </g>
                );
              })}
              <text className="lbl-strong" x={width - right + 8} y={y0 + barH / 2 + 4} style={{ fontSize: 13 }}>
                成功 {int(m.n_success)}/{m.n}
              </text>
            </g>
          );
        })}
      </svg>
      <Tip tip={tip} width={width} />
    </div>
  );
}

/** 表格单元格里的成功率区间：点是实测值，横线是 95% 区间 */
export function RateInterval({ rate, ci, color }: { rate: number; ci: [number, number]; color: string }) {
  const w = 112;
  const x = linear(0, 1, 2, w - 2);
  return (
    <svg width={w} height={16} viewBox={`0 0 ${w} 16`} role="img" aria-label={`成功率 ${pct(rate)}，95% 区间 ${pct(ci[0])} 到 ${pct(ci[1])}`} style={{ verticalAlign: "middle" }}>
      <line x1={x(0)} x2={x(1)} y1={8} y2={8} stroke="#e3e5e8" strokeWidth={2} />
      <line x1={x(ci[0])} x2={x(ci[1])} y1={8} y2={8} stroke={color} strokeWidth={2} />
      <circle cx={x(rate)} cy={8} r={4.5} fill={color} stroke="#fff" strokeWidth={1.5} />
    </svg>
  );
}
