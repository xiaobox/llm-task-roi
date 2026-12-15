import { useJson } from "../lib/data";
import type { CallMap, Summary } from "../lib/types";
import { Case } from "./Case";
import { Conclusion } from "./Conclusion";
import { Levers } from "./Levers";
import { Method } from "./Method";
import { Observe } from "./Observe";
import { Plan } from "./Plan";
import { Tech } from "./Tech";
import { Trace } from "./Trace";
import { DrawerProvider } from "./Drawer";
import { Factory } from "./factory/Factory";
import { OUTLINE } from "./outline";
import { HERO } from "./Hero";
import { Toc } from "./Toc";
import { cny } from "../lib/format";

const RUNS = ["air-zh-flash", "air-zh-v32", "air-zh-glm53"];

export function Proposal() {
  const summary = useJson<Summary>("summary.json");
  const m0 = useJson<CallMap>(`map/${RUNS[0]}.json`);
  const m1 = useJson<CallMap>(`map/${RUNS[1]}.json`);
  const m2 = useJson<CallMap>(`map/${RUNS[2]}.json`);

  const loads = [summary, m0, m1, m2];
  const failed = loads.find((x) => x.status === "error");
  if (failed && failed.status === "error")
    return (
      <div className="boot">
        <p>{failed.message}</p>
        <button onClick={failed.retry}>重试</button>
      </div>
    );
  if (summary.status !== "ready" || m0.status !== "ready" || m1.status !== "ready" || m2.status !== "ready")
    return (
      <div className="boot" aria-busy="true">
        <p>读取实测数据…</p>
      </div>
    );
  const maps = { [RUNS[0]]: m0.data, [RUNS[1]]: m1.data, [RUNS[2]]: m2.data };

  return (
    <DrawerProvider>
      <div className="page">
        <Toc
          kpi={kpiOf(summary.data)}
          foot={
            <>
              <dl>
                <dt>数据</dt>
                <dd>{summary.data.models.length} 个模型 × 50 单实测</dd>
                <dt>价格</dt>
                <dd>
                  公开价目表 <span className="nw">{summary.data.prices.captured_at}</span>
                </dd>
              </dl>
              <p className="toc-note">
                <span className="toc-by">何龙</span> · 个人方案 · 非官方文件
              </p>
            </>
          }
        />

        <main className="main">
          <Conclusion summary={summary.data} />
          <Case summary={summary.data} />
          <Factory summary={summary.data} maps={maps} />
          <Method summary={summary.data} />
          <Levers summary={summary.data} />
          <Tech summary={summary.data} />
          <Observe summary={summary.data} />
          <Trace summary={summary.data} />
          <Plan summary={summary.data} />
          <footer className="byline">
            <p>
              何龙 · 个人方案。模型价格取自硅基流动公开价目表（{summary.data.prices.captured_at}），账单为本人账户实测；这不是硅基流动的官方文件。
            </p>
          </footer>
        </main>
      </div>
    </DrawerProvider>
  );
}

/** 目录右侧每节的关键数：第一节与开场大字同一个数（从实测汇总里取），其余与各节结论里的数一致 */
function kpiOf(s: Summary): Record<string, { value: string; note: string; src?: string }> {
  const lead = s.models.find((m) => m.run === HERO) ?? s.models[0];
  const k: Record<string, { value: string; note: string; src?: string }> = { answer: { value: cny(lead.breakdown.per_done!, { digits: 2 }), note: "每成功完成一单的综合成本", src: lead.name } };
  for (const o of OUTLINE) if (o.kpi) k[o.id] = o.kpi;
  return k;
}
