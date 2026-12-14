const nf0 = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });

/** 金额：小于 1 元给三位小数（模型费常常是几分钱），大数不带小数 */
export function cny(x: number | null | undefined, opts: { digits?: number } = {}): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return "—";
  const a = Math.abs(x);
  const d = opts.digits ?? (a === 0 ? 0 : a < 1 ? 3 : a < 100 ? 2 : a < 10000 ? 0 : 0);
  return `¥${x.toLocaleString("zh-CN", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}

export function wan(x: number): string {
  if (Math.abs(x) >= 10000) return `¥${(x / 10000).toLocaleString("zh-CN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} 万`;
  return cny(x, { digits: 0 });
}

export function pct(x: number | null | undefined, digits = 0): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return "—";
  return `${(x * 100).toFixed(digits)}%`;
}

export function int(x: number): string {
  return nf0.format(x);
}

export function tokens(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e4) return `${(n / 1e3).toFixed(0)}K`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

export function times(x: number): string {
  return x >= 10 ? `${x.toFixed(0)} 倍` : `${x.toFixed(1)} 倍`;
}

export function signedPct(x: number | null): string {
  if (x === null || !Number.isFinite(x)) return "—";
  return `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(0)}%`;
}
