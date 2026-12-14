import { cny, pct } from "../lib/format";
import type { Params, Summary } from "../lib/types";

export function Limits({ summary }: { summary: Summary }) {
  const keys = Object.keys(summary.params) as (keyof Params)[];
  const rates = summary.models.map((m) => m.success_rate);
  const n = summary.models[0].n;
  return (
    <section className="chapter" id="limits">
      <h2>假设与局限：哪些数是测出来的，哪些是我定的</h2>
      <div className="prose">
        <p>
          本页的数字分三种，图表标题旁都有标注。“实测”来自真实调用的记录，可以在仓库里逐条复算。“含假设参数”是实测数据乘上了下面这五个参数。“模拟数据”只出现在“上线以后”一章的月度看板里。
        </p>
      </div>

      <figure className="fig">
        <figcaption>
          <div className="fig-title">五个假设参数和它们的依据</div>
        </figcaption>
        <div className="table-scroll">
          <table className="data" style={{ minWidth: 720 }}>
            <thead>
              <tr>
                <th>参数</th>
                <th className="r">默认值</th>
                <th>依据</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => {
                const p = summary.params[k];
                return (
                  <tr key={k}>
                    <td className="nowrap">{p.label}</td>
                    <td className="r nowrap">{p.unit === "元" ? cny(p.value, { digits: 0 }) : p.value}</td>
                    <td style={{ whiteSpace: "normal", minWidth: 360 }}>
                      {p.basis}
                      {p.source && (
                        <small>
                          出处：<a href={p.source.url}>{p.source.title}</a>
                        </small>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </figure>

      <div className="prose block">
        <h3>这次实测说明不了的事</h3>
        <ul>
          <li>
            <strong>样本小。</strong>每个模型 {n} 个任务、各跑一遍，成功率的区间有十几个百分点宽。同一个任务重复跑多次是否每次都对（评测集作者称为 pass^k），这次没有测；公开榜单显示连续四次都对的概率比单次低 10 到 15 个百分点，线上的稳定性会比这里的单次成功率差。
          </li>
          <li>
            <strong>客户是模型扮演的。</strong>它比真人有耐心，表达也更清楚。真实对话里的错别字、反复改主意、情绪，都会拉低成功率、拉高调用次数。
          </li>
          <li>
            <strong>任务分布不等于真实业务。</strong>评测集有意放了很多卡在规则边界上的难题。真实客服里简单查询占多数，成功率会更高、每单成本会更低；但办错一单的代价不会变。
          </li>
          <li>
            <strong>用的是任务集的中文版。</strong>公开榜单是英文成绩，主流模型的单次成功率在 50% 到 84% 之间；这次三个模型的实测是 {pct(Math.min(...rates))} 到 {pct(Math.max(...rates))}，量级相符，但不能直接和榜单比。
          </li>
          <li>
            <strong>假设没办成的单最后都由人工办成了。</strong>客户直接流失、不再回来的情况没有建模，口碑损失也没有算。真实业务里这一项只会让失败更贵。
          </li>
          <li>
            <strong>只算了模型调用的钱。</strong>Agent 应用本身的研发、运维，知识库和工具接口的维护，都没有摊进来。它们是固定成本，任务量越大摊得越薄，适合单独列一行。
          </li>
          <li>
            <strong>价格是某一天的快照。</strong>模型价格和缓存计费规则都会变。价目表在仓库里是一个带日期的文件，换一份就能重算。
          </li>
        </ul>

        {summary.references.length > 0 && (
          <>
            <h3>参考</h3>
            <ul>
              {summary.references.flatMap((g) =>
                g.items.map((it) => (
                  <li key={it.url}>
                    <a href={it.url}>{it.title}</a>
                  </li>
                )),
              )}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
