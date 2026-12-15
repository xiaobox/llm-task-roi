import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { EASE } from "./ui";

/**
 * 详情抽屉：正文只讲重点，依据、明细、原始记录都收在这里。
 * 不点不出现；点开从右侧滑出（手机上从底部），Esc 或点遮罩关掉，焦点回到原来的按钮。
 */
export interface DrawerContent {
  kicker: string;
  title: string;
  body: ReactNode;
  wide?: boolean;
}

const Ctx = createContext<(c: DrawerContent) => void>(() => {});
export const useDrawer = () => useContext(Ctx);

export function DrawerProvider({ children }: { children: ReactNode }) {
  const [content, setContent] = useState<DrawerContent | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();

  const open = useCallback((c: DrawerContent) => {
    opener.current = document.activeElement as HTMLElement | null;
    setContent(c);
  }, []);
  const close = useCallback(() => {
    setContent(null);
    opener.current?.focus?.();
  }, []);

  useEffect(() => {
    if (!content) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    document.documentElement.classList.add("drawer-open");
    panel.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.documentElement.classList.remove("drawer-open");
    };
  }, [content, close]);

  return (
    <Ctx.Provider value={open}>
      {children}
      <AnimatePresence>
        {content && (
          <motion.div className="drawer-layer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : 0.2 }}>
            <div className="drawer-scrim" onClick={close} />
            <motion.aside
              ref={panel}
              className={`drawer${content.wide ? " wide" : ""}`}
              role="dialog"
              aria-modal="true"
              aria-label={content.title}
              tabIndex={-1}
              initial={reduced ? false : { x: 40, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={reduced ? { opacity: 0 } : { x: 40, opacity: 0 }}
              transition={{ duration: 0.35, ease: EASE }}
            >
              <header className="drawer-head">
                <div>
                  <div className="drawer-kicker">{content.kicker}</div>
                  <h3 className="drawer-title">{content.title}</h3>
                </div>
                <button className="drawer-close" onClick={close} aria-label="关闭">
                  <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
                    <path d="M4 4l12 12M16 4L4 16" stroke="currentColor" strokeWidth="2" />
                  </svg>
                </button>
              </header>
              <div className="drawer-body">{content.body}</div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </Ctx.Provider>
  );
}

/** 正文里“展开看依据”的入口：一个低调的文字按钮 */
export function More({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button className="more" onClick={onClick}>
      {children}
      <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden>
        <path d="M3 9l6-6M4 3h5v5" stroke="currentColor" strokeWidth="1.6" fill="none" />
      </svg>
    </button>
  );
}
