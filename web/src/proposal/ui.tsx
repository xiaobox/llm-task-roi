import { animate, useInView, useMotionValue, useMotionValueEvent, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { byId } from "./outline";

export const EASE = [0.22, 1, 0.36, 1] as const;

/** 数字滚到目标值。第一次进入视口才开始滚，之后值变了就从当前值滚过去 */
export function Num({ value, format, duration = 0.9, delay = 0, from }: { value: number; format: (v: number) => string; duration?: number; delay?: number; from?: number }) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true });
  const start = reduced ? value : (from ?? value);
  const mv = useMotionValue(start);
  const [text, setText] = useState(() => format(start));
  useMotionValueEvent(mv, "change", (v) => setText(format(v)));
  useEffect(() => {
    if (reduced) {
      mv.set(value);
      setText(format(value));
      return;
    }
    if (!seen) return;
    const c = animate(mv, value, { duration, delay, ease: EASE });
    return () => c.stop();
    // format 是纯函数，变了不需要重跑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, seen, reduced, duration, delay]);
  return (
    <span ref={ref} className="num">
      {text}
    </span>
  );
}

export type Basis = "real" | "assume" | "sim" | "whatif" | "verify";
const BASIS: Record<Basis, string> = { real: "实测", assume: "假设", sim: "模拟", whatif: "推演", verify: "待贵司验证" };

/** 数字的来历。每个结论旁边都标清楚是测出来的、假设的、模拟的还是推演的 */
export function Tag({ kind, children }: { kind: Basis; children?: ReactNode }) {
  return <span className={`tag tag-${kind}`}>{children ?? BASIS[kind]}</span>;
}

/** 每节的页眉：编号、短名、标题、一句结论、适用范围 */
export function SecHead({ id, tags, lead }: { id: string; tags?: ReactNode; lead?: ReactNode }) {
  const s = byId(id);
  return (
    <header className="sec-head">
      <div className="sec-eyebrow">
        <span className="sec-no">{s.no}</span>
        <span className="sec-short">{s.short}</span>
        {tags}
      </div>
      <h2 className="sec-title">{s.title}</h2>
      <p className="sec-lead">{lead ?? s.claim}</p>
    </header>
  );
}

export function Scope({ id, children }: { id: string; children?: ReactNode }) {
  return (
    <p className="sec-scope">
      <b>适用范围</b>
      {children ?? byId(id).scope}
    </p>
  );
}
