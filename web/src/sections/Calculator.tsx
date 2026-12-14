import { useId, useState } from "react";
import { Figure, ModelName } from "../charts/parts";
import { BreakevenChart } from "../charts/lines";
import { breakeven, cpst, cpstCurve, roi } from "../lib/calc";
import { cny, pct, signedPct, wan } from "../lib/format";
import { modelStyle } from "../lib/theme";
import type { Breakdown, ModelSummary, Params, Summary } from "../lib/types";

type Item = { model: ModelSummary; b: Breakdown };

const FIELDS: { key: keyof Params; min: number; max: number; step: number; hint: string }[] = [
  { key: "handoff_cost", min: 0, max: 60, step: 0.5, hint: "一位坐席把一单从头办完的全成本：工资、社保、场地、管理摊销" },
  { key: "rework_cost", min: 0, max: 200, step: 1, hint: "办错之后查清原因、把订单改回来、安抚客户花的人工" },
  { key: "compensation", min: 0, max: 500, step: 5, hint: "办错造成的直接损失：多退的钱、补的差价、给的补偿券" },
  { key: "human_baseline", min: 1, max: 60, step: 0.5, hint: "不用 Agent，同样的任务全由人工办，每单的成本" },
  { key: "discount", min: 0.3, max: 1, step: 0.01, hint: "1 是公开价目表；0.8 表示模型费打八折" },
];

function Field(props: { label: string; unit: string; hint: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? String(props.value);
  const parsed = Number(shown);
  const bad = text !== null && (shown.trim() === "" || !Number.isFinite(parsed) || parsed < props.min || parsed > props.max);
  return (
    <div className="field">
      <label htmlFor={id}>
        <span>{props.label}</span>
        {props.unit && <span className="faint">{props.unit}</span>}
      </label>
      <span className="hint">{props.hint}</span>
      <div className="row">
        <input
          type="range"
          aria-label={props.label}
          min={props.min}
          max={props.max}
          step={props.step}
          value={props.value}
          onChange={(e) => {
            setText(null);
            props.onChange(Number(e.target.value));
          }}
        />
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min={props.min}
          max={props.max}
          step={props.step}
          value={shown}
          aria-invalid={bad}
          onChange={(e) => {
            setText(e.target.value);
            const v = Number(e.target.value);
            if (e.target.value.trim() !== "" && Number.isFinite(v) && v >= props.min && v <= props.max) props.onChange(v);
          }}
          onBlur={() => setText(null)}
        />
      </div>
      {bad && (
        <div className="err" role="alert">
          请填 {props.min} 到 {props.max} 之间的数，图表暂时按 {props.value} 计算。
        </div>
      )}
    </div>
  );
}

export function Calculator(props: { summary: Summary; live: Item[]; params: Params; defaults: Params; onChange: (p: Params) => void }) {
  const { summary, live, params, defaults } = props;
  const [volume, setVolume] = useState(30000);
  const changed = (Object.keys(defaults) as (keyof Params)[]).some((k) => defaults[k] !== params[k]);
  const ranked = [...live].sort((a, b) => (a.b.per_done ?? 0) - (b.b.per_done ?? 0));
  const best = ranked[0];

  // 两种“省钱”手段放在一把尺子上比：模型费再降一成，和成功率提高一个点
  const lever = best
    ? (() => {
        const now = best.b.per_done ?? 0;
        const cheaper = cpst(best.model.rows, { ...params, discount: params.discount * 0.9 }).per_done ?? 0;
        const f = cpstCurve(best.model.rows, params);
        return { byDiscount: now - cheaper, byQuality: f(0) / 100 - f(1) / 100 };
      })()
    : null;

  const pairs = [];
  for (let i = 0; i < live.length; i++) {
    for (let j = 0; j < live.length; j++) {
      if (i === j) continue;
      const a = live[i];
      const b = live[j];
      if (a.model.price.input >= b.model.price.input) continue;
      pairs.push({ cheap: a.model, rich: b.model, need: breakeven(a.model.rows, b.model.rows, params) });
    }
  }

  return (
    <section className="chapter" id="calculator">
      <h2>换成你的数，结论会不会变</h2>
      <div className="prose">
        <p>
          上面的结论里有五个数不是实测出来的，是假设：一单人工多少钱、返工多少钱、赔多少、纯人工的基线、有没有折扣。每家企业都不一样。把它们改成你自己的数，结果和图会跟着重算；模型的用量和每个任务的结果仍然用实测数据。
        </p>
      </div>

      <div className="calc">
        <div className="calc-controls">
          {FIELDS.map((f) => (
            <Field
              key={f.key}
              label={summary.params[f.key].label}
              unit={summary.params[f.key].unit}
              hint={f.hint}
              min={f.min}
              max={f.max}
              step={f.step}
              value={params[f.key]}
              onChange={(v) => props.onChange({ ...params, [f.key]: v })}
            />
          ))}
          <Field label="每月任务量" unit="单" hint="只用来把每单的差额换算成每月的钱" min={100} max={2000000} step={100} value={volume} onChange={setVolume} />
          <div>
            <button className="btn" disabled={!changed} onClick={() => props.onChange(defaults)} style={changed ? undefined : { opacity: 0.5, cursor: "default" }}>
              恢复默认值
            </button>
          </div>
        </div>

        <div style={{ minWidth: 0 }}>
          <div className="table-scroll">
            <table className="data" aria-live="polite" style={{ minWidth: 560 }}>
              <thead>
                <tr>
                  <th>模型</th>
                  <th className="r">办成一单的全成本</th>
                  <th className="r">对比纯人工</th>
                  <th className="r">投入产出比</th>
                  <th className="r">每月总成本</th>
                </tr>
              </thead>
              <tbody>
                {live.map(({ model, b }) => {
                  const r = roi(b.per_done, params.human_baseline);
                  const diff = b.per_done === null ? null : params.human_baseline - b.per_done;
                  const monthly = (b.per_done ?? 0) * volume;
                  return (
                    <tr key={model.run}>
                      <td>
                        <ModelName name={model.name} color={modelStyle(model.run).color} />
                      </td>
                      <td className={`r${best && model.run === best.model.run ? " best" : ""}`} style={{ fontWeight: 600 }}>
                        {cny(b.per_done)}
                      </td>
                      <td className="r" style={{ color: diff === null ? undefined : diff >= 0 ? "var(--good)" : "var(--bad)" }}>
                        {diff === null ? "—" : `${diff >= 0 ? "每单省 " : "每单多花 "}${cny(Math.abs(diff))}`}
                      </td>
                      <td className="r">{signedPct(r)}</td>
                      <td className="r">{wan(monthly)}</td>
                    </tr>
                  );
                })}
                <tr>
                  <td>纯人工</td>
                  <td className="r">{cny(params.human_baseline)}</td>
                  <td className="r faint">基线</td>
                  <td className="r faint">—</td>
                  <td className="r">{wan(params.human_baseline * volume)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {lever && best && (
            <div className="callout" style={{ maxWidth: "none" }}>
              以 {best.model.name} 为例：模型费再降一成，每单省 <b className="num">{cny(lever.byDiscount)}</b>；成功率提高 1 个百分点，每单省 <b className="num">{cny(lever.byQuality)}</b>
              {lever.byDiscount > 0 && lever.byQuality > 0 && (
                <>
                  ，是前者的 <b className="num">{(lever.byQuality / lever.byDiscount).toFixed(1)}</b> 倍
                </>
              )}
              。折扣谈下来是一次性的，成功率可以一个点一个点往上做。
            </div>
          )}

          <Figure
            tag="assume"
            title="成功率每掉一个点，办成一单要多花多少钱"
            sub="每条线是一个模型：用它实测的每任务模型费和失败后的平均人工成本，画出不同成功率下办成一单的全成本。圆点是实测位置。"
            note="读法：线越陡，这个模型失败一次越贵（办错的比例高）。看哪条线在点线（纯人工）下面，以及便宜模型的线要往右走到哪里，才能降到和贵模型的圆点一样高。直线假设失败类型的比例不变，只改成功率。"
          >
            <BreakevenChart models={live.map((i) => i.model)} params={params} />
          </Figure>

          <div className="table-scroll block">
            <table className="data" style={{ minWidth: 520 }}>
              <thead>
                <tr>
                  <th>便宜的换贵的，值不值</th>
                  <th className="r">便宜模型需要的成功率</th>
                  <th className="r">它的实测成功率</th>
                  <th>结论</th>
                </tr>
              </thead>
              <tbody>
                {pairs.map((p) => {
                  const ok = p.need !== null && p.cheap.success_rate >= p.need;
                  return (
                    <tr key={`${p.cheap.run}-${p.rich.run}`}>
                      <td>
                        {p.cheap.name} 对 {p.rich.name}
                      </td>
                      <td className="r">{p.need === null ? "到 100% 也追不上" : p.need === 0 ? "不论多少都更省" : pct(p.need, 1)}</td>
                      <td className="r">{pct(p.cheap.success_rate)}</td>
                      <td>{ok ? `用 ${p.cheap.name} 更省` : `用 ${p.rich.name} 更省`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
