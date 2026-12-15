import { useEffect, useRef, useState, type ReactNode } from "react";
import { OUTLINE } from "./outline";
import { Icon } from "./icons";

/** 按客户会问的顺序分三段：花了多少 → 怎么算出来的 → 怎么用到自己的业务上。段与段之间只用留白隔开 */
const BREAK_AFTER = new Set(["map", "levers"]);

type Kpi = { value: string; note: string; src?: string };

/**
 * 目录只回答三件事：我在哪一节、这一节的结论是哪个数、后面还有什么。
 * 当前一节是唯一的重心：名字加粗，下面一条细线是这一节读到了哪儿，再下面是这一节的那个数；
 * 其余各节退成安静的导航。
 */
/** 标题进入视口上方 55% 就算读到了这一节：上一节的最后一行这时已经退到视口上部 */
const LINE = 0.55;

export function Toc({ kpi, foot }: { kpi: Record<string, Kpi>; foot: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [active, setActive] = useState(OUTLINE[0].id);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // 各节标题的绝对位置只在尺寸变化时量一次，滚动时不读布局
    let tops: number[] = [];
    let ids: string[] = [];
    let max = 1;
    const measure = () => {
      const pairs = OUTLINE.map((s) => [s.id, document.getElementById(s.id)?.querySelector<HTMLElement>(".sec-title") ?? document.getElementById(s.id)] as const).filter(
        (x): x is readonly [string, HTMLElement] => !!x[1],
      );
      ids = pairs.map((x) => x[0]);
      tops = pairs.map((x) => x[1].getBoundingClientRect().top + window.scrollY);
      max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    };
    let lockTo: string | null = null;
    let cur = OUTLINE[0].id;
    let lockTimer = 0;
    let raf = 0;
    const update = () => {
      raf = 0;
      const y = window.scrollY;
      const line = y + window.innerHeight * LINE;
      let i = 0;
      while (i + 1 < tops.length && tops[i + 1] <= line) i++;
      if (y >= max - 2) i = tops.length - 1;
      el.style.setProperty("--read", String(Math.min(1, Math.max(0, y / max))));
      const next = i + 1 < tops.length ? tops[i + 1] : max + window.innerHeight * LINE;
      el.style.setProperty("--sec", String(Math.min(1, Math.max(0, (line - tops[i]) / Math.max(1, next - tops[i])))));
      if (!lockTo && ids[i] && ids[i] !== cur) {
        cur = ids[i];
        setActive(cur);
      }
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    const remeasure = () => {
      measure();
      onScroll();
    };
    // 点目录跳转：立刻亮目标节，滚动途中经过的节不闪
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
      const id = a?.getAttribute("href")?.slice(1);
      if (!id || !ids.includes(id)) return;
      lockTo = id;
      cur = id;
      setActive(id);
      clearTimeout(lockTimer);
      lockTimer = window.setTimeout(release, 1500);
    };
    const release = () => {
      lockTo = null;
      onScroll();
    };
    const onScrollEnd = () => {
      if (lockTo) {
        clearTimeout(lockTimer);
        lockTimer = window.setTimeout(release, 80);
      }
    };
    measure();
    update();
    const ro = new ResizeObserver(remeasure);
    ro.observe(document.body);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scrollend", onScrollEnd);
    window.addEventListener("resize", remeasure);
    el.addEventListener("click", onClick);
    document.fonts?.ready.then(remeasure);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(lockTimer);
      ro.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("scrollend", onScrollEnd);
      window.removeEventListener("resize", remeasure);
      el.removeEventListener("click", onClick);
    };
  }, []);

  const at = OUTLINE.findIndex((s) => s.id === active);

  return (
    <nav ref={ref} className="toc" aria-label="目录">
      <a className="toc-brand" href="#answer">
        <b>
          办成一单的
          <br />
          真实成本
        </b>
        <span>单个成功任务 ROI</span>
      </a>
      <p className="toc-scene" title="本页用的示例场景">
        <Icon name="plane" size={16} />
        <span>
          <em>示例场景</em>
          <b>航司售后客服 Agent</b>
        </span>
      </p>
      <ol className="toc-list">
        {OUTLINE.map((s, i) => {
          const on = s.id === active;
          const k = kpi[s.id];
          return (
            <li key={s.id} className={`${on ? "on" : i < at ? "past" : ""}${BREAK_AFTER.has(s.id) ? " brk" : ""}`}>
              <a href={`#${s.id}`} aria-current={on ? "location" : undefined}>
                <span className="toc-no">{s.no}</span>
                <span className="toc-name">{s.short}</span>
              </a>
              <div className="toc-now" aria-hidden={!on}>
                <div>
                  <span className="toc-prog">
                    <i />
                  </span>
                  {k && (
                    <>
                      <p className="toc-fig num">{k.value}</p>
                      <p className="toc-cap">
                        {k.note}
                        {k.src && <span className="toc-src">{k.src}</span>}
                      </p>
                    </>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="toc-foot">{foot}</div>
    </nav>
  );
}
