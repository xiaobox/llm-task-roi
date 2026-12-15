import { useLayoutEffect, useRef, useState } from "react";

/** 图表按容器的真实像素宽度绘制，字号不随缩放变化 */
export function useWidth<T extends HTMLElement>(fallback = 720): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // 用布局宽度，不受转场缩放影响
    const apply = () => setWidth(Math.max(280, Math.round(el.clientWidth)));
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}
