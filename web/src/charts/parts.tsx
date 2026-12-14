import { useCallback, useState, type ReactNode } from "react";

export function Figure(props: { title: ReactNode; sub?: ReactNode; tag?: "sim" | "real" | "assume"; note?: ReactNode; children: ReactNode; id?: string }) {
  const tagText = props.tag === "sim" ? "模拟数据" : props.tag === "real" ? "实测" : props.tag === "assume" ? "含假设参数" : null;
  return (
    <figure className="fig" id={props.id}>
      <figcaption>
        <div className="fig-title">
          {props.title}
          {tagText && <span className={`tag-${props.tag}`}>{tagText}</span>}
        </div>
        {props.sub && <div className="fig-sub">{props.sub}</div>}
      </figcaption>
      {props.children}
      {props.note && <div className="fig-note">{props.note}</div>}
    </figure>
  );
}

export interface TipState {
  x: number;
  y: number;
  content: ReactNode;
}

/** 悬停、键盘聚焦、触屏点按共用的提示层 */
export function useTip() {
  const [tip, setTip] = useState<TipState | null>(null);
  const show = useCallback((e: { clientX: number; clientY: number; currentTarget: Element }, content: ReactNode) => {
    const wrap = (e.currentTarget.closest(".chart-wrap") as HTMLElement | null)?.getBoundingClientRect();
    if (!wrap) return;
    setTip({ x: e.clientX - wrap.left, y: e.clientY - wrap.top, content });
  }, []);
  const showAt = useCallback((x: number, y: number, content: ReactNode) => setTip({ x, y, content }), []);
  const hide = useCallback(() => setTip(null), []);
  return { tip, show, showAt, hide };
}

export function Tip({ tip, width }: { tip: TipState | null; width: number }) {
  if (!tip) return null;
  const flip = tip.x > width * 0.6;
  return (
    <div className="tip" role="status" style={{ left: flip ? undefined : tip.x + 14, right: flip ? width - tip.x + 14 : undefined, top: Math.max(0, tip.y - 12) }}>
      {tip.content}
    </div>
  );
}

export function TipRow({ color, label, value }: { color?: string; label: ReactNode; value: ReactNode }) {
  return (
    <div className="tip-row">
      <span>
        {color && <i style={{ background: color }} />}
        {label}
      </span>
      <span>{value}</span>
    </div>
  );
}

export function ModelName({ name, tier, color }: { name: string; tier?: string; color: string }) {
  return (
    <span className="model-name">
      <i style={{ background: color }} />
      {name}
      {tier && <small>{tier}</small>}
    </span>
  );
}
