/** 场景图标：自绘，24 × 24，线宽 1.8，颜色跟随文字 */

export type IconName = "plane" | "cancel" | "flown" | "seat" | "pax" | "bags" | "pay" | "comp" | "headset";

const PATHS: Record<IconName, string> = {
  // 俯视的客机，机头朝右（实心）
  plane: "M21.5 12c0-.8-.7-1.4-1.5-1.4h-5.2L10.2 3H8.4l2.3 7.6H5.6L4 8.4H2.7l1 3.6-1 3.6H4l1.6-2.2h5.1l-2.3 7.6h1.8l4.6-7.6H20c.8 0 1.5-.6 1.5-1.4z",
  // 机票 + 叉
  cancel: "M3 7.5h18v3a1.6 1.6 0 0 0 0 3v3H3v-3a1.6 1.6 0 0 0 0-3zM9.5 9.6l5 4.8M14.5 9.6l-5 4.8",
  // 航段：起点已过、终点未到
  flown: "M3.5 17h17M5 17a2 2 0 1 0 0-.01M19 17a2 2 0 1 0 0-.01M6.5 13.5C9 8 15 8 17.5 13.5M10.5 8.9l1.5-1.6 1.5 1.6",
  // 座椅
  seat: "M7 4.5v9.5h9.5M7 14l-1.5 5.5M16.5 14l1.5 5.5M7 9.5h6.5a2 2 0 0 1 2 2V14",
  // 两位乘客
  pax: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3.5 19.5c.4-3.3 2.6-5.2 5.5-5.2s5.1 1.9 5.5 5.2M16 11.2a2.6 2.6 0 1 0-.9-5M17 14.4c2 .5 3.3 2.2 3.5 5.1",
  // 行李箱
  bags: "M6 7.5h12a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 18 19.5H6A1.5 1.5 0 0 1 4.5 18V9A1.5 1.5 0 0 1 6 7.5zM9 7.5V5.2c0-.4.3-.7.7-.7h4.6c.4 0 .7.3.7.7v2.3M9 11v5M15 11v5",
  // 银行卡
  pay: "M3.5 6.5h17v11h-17zM3.5 10h17M6.5 14.5h4",
  // 硬币：补偿
  comp: "M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17zM9 7.5l3 4 3-4M12 11.5V17M9.2 12.6h5.6M9.2 15h5.6",
  // 客服耳机
  headset: "M4.5 14v-2a7.5 7.5 0 0 1 15 0v2M4.5 13.5h2.5v5H5.5a1 1 0 0 1-1-1zM19.5 13.5H17v5h1.5a1 1 0 0 0 1-1zM17 18.5c0 1.4-1.6 2-4 2",
};

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={`ic${className ? ` ${className}` : ""}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {name === "plane" ? <path d={PATHS.plane} fill="currentColor" /> : <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
}

/** 规则编号 → 图标 */
export const RULE_ICON: Record<string, IconName> = { cancel: "cancel", flown: "flown", basic: "seat", pax: "pax", bags: "bags", pay: "pay", comp: "comp" };
