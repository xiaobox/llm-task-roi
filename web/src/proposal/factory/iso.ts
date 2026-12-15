/** 等距投影：x 轴朝右下，y 轴朝左下，z 朝上。世界坐标一个单位 = U 个画面像素 */
export type V3 = [number, number, number];
export const U = 30;
const C = Math.cos(Math.PI / 6);

export function proj([x, y, z]: V3): [number, number] {
  return [(x - y) * C * U, (x + y) * 0.5 * U - z * U];
}

const pts = (vs: V3[]) => vs.map((v) => proj(v).map((n) => n.toFixed(1)).join(",")).join(" ");

export interface Box {
  x: number;
  y: number;
  z: number;
  w: number; // 沿 x
  d: number; // 沿 y
  h: number; // 沿 z
}

/** 一个长方体看得见的三个面：顶面、朝左下的 +y 面、朝右下的 +x 面 */
export function faces({ x, y, z, w, d, h }: Box) {
  const t = z + h;
  return {
    top: pts([
      [x, y, t],
      [x + w, y, t],
      [x + w, y + d, t],
      [x, y + d, t],
    ]),
    left: pts([
      [x, y + d, z],
      [x + w, y + d, z],
      [x + w, y + d, t],
      [x, y + d, t],
    ]),
    right: pts([
      [x + w, y, z],
      [x + w, y + d, z],
      [x + w, y + d, t],
      [x + w, y, t],
    ]),
  };
}

/** 地面上的一块平面（传送带、通道），z 为高度 */
export function flat(x: number, y: number, w: number, d: number, z = 0) {
  return pts([
    [x, y, z],
    [x + w, y, z],
    [x + w, y + d, z],
    [x, y + d, z],
  ]);
}

/** 任意四边形（斜向的分流带） */
export function quad(a: V3, b: V3, c: V3, d: V3) {
  return pts([a, b, c, d]);
}

/** 地面上的一条线 */
export const line = (a: V3, b: V3) => pts([a, b]);

/** 中心的远近：x + y 越大越靠近观者。只在两个盒子互相穿插、分不出前后时兜底用 */
export const depth = (b: Box) => b.x + b.w / 2 + b.y + b.d / 2 + b.z * 0.01;

const E = 1e-6;
/** a 在 b 后面（先画 a）返回负数。观者在 +x、+y、+z 方向：
 *  两个不相交的长方体总能在某一根轴上分开，分开的那根轴上坐标小的一方在后面。 */
function behindFirst(a: Box, b: Box): number {
  if (a.x + a.w <= b.x + E) return -1;
  if (b.x + b.w <= a.x + E) return 1;
  if (a.y + a.d <= b.y + E) return -1;
  if (b.y + b.d <= a.y + E) return 1;
  if (a.z + a.h <= b.z + E) return -1;
  if (b.z + b.h <= a.z + E) return 1;
  return depth(a) - depth(b) || -1;
}

function screenBounds(b: Box): [number, number, number, number] {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const x of [b.x, b.x + b.w])
    for (const y of [b.y, b.y + b.d])
      for (const z of [b.z, b.z + b.h]) {
        const [sx, sy] = proj([x, y, z]);
        if (sx < x0) x0 = sx;
        if (sx > x1) x1 = sx;
        if (sy < y0) y0 = sy;
        if (sy > y1) y1 = sy;
      }
  return [x0, x1, y0, y1];
}

/** 等轴测的遮挡顺序：只比较画面上会重叠的两两盒子，排出“谁挡谁”，再按拓扑序画。
 *  比只按中心远近排可靠：大台子上的小方块、长传送带后面的柜台都不会被画反。 */
export function isoSort<T extends { box: Box }>(items: T[]): T[] {
  const n = items.length;
  const bb = items.map((it) => screenBounds(it.box));
  const behind: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const a = bb[i];
      const b = bb[j];
      if (a[1] <= b[0] + 0.5 || b[1] <= a[0] + 0.5 || a[3] <= b[2] + 0.5 || b[3] <= a[2] + 0.5) continue;
      if (behindFirst(items[i].box, items[j].box) < 0) behind[j].push(i);
      else behind[i].push(j);
    }
  const seq = Array.from({ length: n }, (_, i) => i).sort((a, b) => depth(items[a].box) - depth(items[b].box));
  const state = new Uint8Array(n);
  const out: T[] = [];
  const visit = (i: number) => {
    if (state[i]) return;
    state[i] = 1;
    for (const k of behind[i]) visit(k);
    state[i] = 2;
    out.push(items[i]);
  };
  for (const i of seq) visit(i);
  return out;
}
