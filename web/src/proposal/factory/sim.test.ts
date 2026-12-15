import { describe, expect, it } from "vitest";
import { cpst } from "../../lib/calc";
import type { CallMap, Params, Summary } from "../../lib/types";
import { isoSort, proj, type Box } from "./iso";
import { CUBE, FIXTURES, binPos, buildPlan, meters, posAt, slotPos } from "./sim";

import summaryJson from "../../../public/data/summary.json";
import flash from "../../../public/data/map/air-zh-flash.json";
import v32 from "../../../public/data/map/air-zh-v32.json";
import glm from "../../../public/data/map/air-zh-glm53.json";

const summary = summaryJson as unknown as Summary;
const MAPS: Record<string, CallMap> = { "air-zh-flash": flash as unknown as CallMap, "air-zh-v32": v32 as unknown as CallMap, "air-zh-glm53": glm as unknown as CallMap };
const P = Object.fromEntries(Object.entries(summary.params).map(([k, v]) => [k, v.value])) as unknown as Params;

const EPS = 1e-3;
const cubeBox = (p: [number, number, number]): Box => ({ x: p[0] - CUBE / 2, y: p[1] - CUBE / 2, z: p[2], w: CUBE, d: CUBE, h: CUBE });
const overlapOnScreen = (a: Box, b: Box) => {
  const bb = (q: Box) => {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const x of [q.x, q.x + q.w]) for (const y of [q.y, q.y + q.d]) for (const z of [q.z, q.z + q.h]) {
      const [sx, sy] = proj([x, y, z]);
      xs.push(sx);
      ys.push(sy);
    }
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  };
  const [a0, a1, a2, a3] = bb(a);
  const [b0, b1, b2, b3] = bb(b);
  return a1 > b0 + 0.5 && b1 > a0 + 0.5 && a3 > b2 + 0.5 && b3 > a2 + 0.5;
};
const hits = (a: Box, b: Box) =>
  a.x + a.w > b.x + EPS && b.x + b.w > a.x + EPS && a.y + a.d > b.y + EPS && b.y + b.d > a.y + EPS && a.z + a.h > b.z + EPS && b.z + b.h > a.z + EPS;

describe("工单时间表", () => {
  for (const m of summary.models) {
    const map = MAPS[m.run];
    const plan = buildPlan(map, P);

    it(`${m.name}：时钟走到终点时，四项成本等于成本算法的结果`, () => {
      const b = cpst(m.rows, P);
      const end = meters(plan, plan.T);
      expect(end.fee).toBeCloseTo(b.model_on_success + b.model_on_failure, 3);
      expect(end.handoff).toBeCloseTo(b.handoff_planned + b.handoff_failure, 6);
      expect(end.rework).toBeCloseTo(b.rework, 6);
      expect(end.comp).toBeCloseTo(b.compensation, 6);
      expect(end.total).toBeCloseTo(b.total, 3);
      expect(end.done).toBe(map.tasks.length);
      expect(end.calls).toBe(map.tasks.reduce((a, t) => a + t.c.length, 0));
      expect(end.lane.ok).toBe(m.outcomes.resolved ?? 0);
      expect(end.lane.wrong).toBe(m.outcomes.wrong_action ?? 0);
    });

    it(`${m.name}：开始前什么都没发生，每单从自己的格位出发、落在本路办结区自己的格位上`, () => {
      const start = meters(plan, 0);
      expect(start.total).toBe(0);
      expect(start.done).toBe(0);
      expect(new Set(plan.orders.map((o) => o.inSlot)).size).toBe(plan.orders.length);
      expect(new Set(plan.orders.map((o) => `${o.lane}-${o.slot}`)).size).toBe(plan.orders.length);
      for (const o of plan.orders) {
        expect(posAt(o, 0)).toEqual(slotPos(o.inSlot));
        expect(posAt(o, plan.T)).toEqual(binPos(o.lane, o.slot));
        expect(posAt(o, (o.tIn + o.tOut) / 2)).toBeNull();
        expect(o.tIn).toBeLessThan(o.tOut);
        expect(o.tOut).toBeLessThan(o.tCheck);
        expect(o.tCheck).toBeLessThan(o.tDone);
      }
    });

    it(`${m.name}：任何时刻两单都不叠在一起，也不穿过任何设施`, () => {
      const bad: string[] = [];
      for (let t = 0; t <= plan.T; t += 0.01) {
        const cubes = plan.orders.flatMap((o) => {
          const p = posAt(o, t);
          return p ? [{ id: o.id, b: cubeBox(p) }] : [];
        });
        for (let i = 0; i < cubes.length; i++) {
          for (let j = i + 1; j < cubes.length; j++) if (hits(cubes[i].b, cubes[j].b)) bad.push(`t=${t.toFixed(2)} 第 ${cubes[i].id} 单与第 ${cubes[j].id} 单`);
          for (const f of FIXTURES) if (hits(cubes[i].b, f.box)) bad.push(`t=${t.toFixed(2)} 第 ${cubes[i].id} 单穿过 ${f.key}`);
        }
        if (bad.length > 5) break;
      }
      expect(bad).toEqual([]);
    });
  }
});

describe("等轴测遮挡顺序", () => {
  it("设施两两不相交", () => {
    const bad: string[] = [];
    for (let i = 0; i < FIXTURES.length; i++) for (let j = i + 1; j < FIXTURES.length; j++) if (hits(FIXTURES[i].box, FIXTURES[j].box)) bad.push(`${FIXTURES[i].key} × ${FIXTURES[j].key}`);
    expect(bad).toEqual([]);
  });

  it("真实场景里，任意两件在某根轴上分得开的东西，后面的先画", () => {
    const plan = buildPlan(MAPS["air-zh-v32"], P);
    for (const t of [3, 8, 14, plan.T]) {
      const items = [
        ...FIXTURES.map((f) => ({ key: f.key, box: f.box })),
        ...plan.orders.flatMap((o) => {
          const p = posAt(o, t);
          return p ? [{ key: `o${o.id}`, box: cubeBox(p) }] : [];
        }),
      ];
      const pos = new Map(isoSort(items).map((it, i) => [it.key, i]));
      const bad: string[] = [];
      for (const a of items)
        for (const b of items) {
          if (a === b) continue;
          const sep = a.box.x + a.box.w <= b.box.x + EPS || a.box.y + a.box.d <= b.box.y + EPS || a.box.z + a.box.h <= b.box.z + EPS;
          const back = b.box.x + b.box.w <= a.box.x + EPS || b.box.y + b.box.d <= a.box.y + EPS || b.box.z + b.box.h <= a.box.z + EPS;
          if (sep && !back && pos.get(a.key)! > pos.get(b.key)! && overlapOnScreen(a.box, b.box)) bad.push(`t=${t.toFixed(1)} ${a.key} 应先于 ${b.key}`);
        }
      expect(bad.slice(0, 5)).toEqual([]);
    }
  });

  const order = (boxes: Record<string, Box>) => isoSort(Object.entries(boxes).map(([key, box]) => ({ key, box }))).map((it) => it.key);

  it("放在台子上的方块画在台子之后，哪怕台子的中心离观者更近", () => {
    const keys = order({
      cube: { x: 21.4, y: -1.2, z: 0.22, w: 0.42, d: 0.42, h: 0.42 },
      bin: { x: 21.05, y: -1.45, z: 0, w: 4.2, d: 2.9, h: 0.22 },
    });
    expect(keys.indexOf("bin")).toBeLessThan(keys.indexOf("cube"));
  });

  it("传送带后面的柜台画在传送带之前", () => {
    const keys = order({
      belt: { x: 12.6, y: 3.64, z: 0, w: 8.35, d: 0.72, h: 0.16 },
      counter: { x: 17, y: 2.35, z: 0, w: 2, d: 0.95, h: 0.62 },
    });
    expect(keys.indexOf("counter")).toBeLessThan(keys.indexOf("belt"));
  });

  it("从门下穿过的方块画在门梁之前、门柱之间", () => {
    const keys = order({
      top: { x: 10.1, y: -0.78, z: 1.05, w: 0.3, d: 1.56, h: 0.24 },
      near: { x: 10.1, y: 0.52, z: 0, w: 0.3, d: 0.26, h: 1.05 },
      cube: { x: 10.04, y: -0.21, z: 0.16, w: 0.42, d: 0.42, h: 0.42 },
      far: { x: 10.1, y: -0.78, z: 0, w: 0.3, d: 0.26, h: 1.05 },
    });
    expect(keys.indexOf("far")).toBeLessThan(keys.indexOf("cube"));
    expect(keys.indexOf("cube")).toBeLessThan(keys.indexOf("near"));
    expect(keys.indexOf("cube")).toBeLessThan(keys.indexOf("top"));
  });
});
