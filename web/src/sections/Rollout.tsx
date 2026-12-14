export function Rollout() {
  return (
    <section className="chapter" id="rollout">
      <h2>落地：平台只有一半的数据，另一半在客户自己的系统里</h2>
      <div className="prose">
        <p>
          这套算法需要四样数据：每次调用花了多少钱、这次调用属于哪个任务、这个任务办成没有、没办成之后又花了多少人工。模型平台只有第一样。后三样都在客户的应用、订单系统和客服系统里。所以这件事没法由平台出一张更细的账单来解决，要两边各出一半，再用一个关联键接起来。
        </p>
      </div>

      <figure className="fig">
        <figcaption>
          <div className="fig-title">谁手里有什么</div>
        </figcaption>
        <div className="table-scroll">
          <table className="data" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th>需要的数据</th>
                <th>在谁手里</th>
                <th>怎么拿到</th>
                <th>这次实测里的对应物</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>每次调用的用量、缓存命中、费用</td>
                <td>平台</td>
                <td>每次响应里的用量字段；费用明细按天、按密钥、按模型导出</td>
                <td>记账转发写下的账本</td>
              </tr>
              <tr>
                <td>这次调用属于哪个任务</td>
                <td>客户的应用</td>
                <td>发请求时把任务编号放进请求头，平台在响应头里原样带回</td>
                <td>请求编号 X-Trace-Id</td>
              </tr>
              <tr>
                <td>任务办成没有</td>
                <td>客户的订单系统、工单系统</td>
                <td>订单状态、退款流水、窗口期内有没有再次来访</td>
                <td>评测程序对订单数据库的核对</td>
              </tr>
              <tr>
                <td>没办成之后花的人工、赔的钱</td>
                <td>客户的客服系统、财务</td>
                <td>转人工记录、改单记录、补偿流水，按订单号关联回任务</td>
                <td>三个假设参数</td>
              </tr>
              <tr>
                <td>纯人工办一单多少钱</td>
                <td>客户的财务、运营</td>
                <td>坐席人工成本 ÷ 人均处理量</td>
                <td>一个假设参数</td>
              </tr>
            </tbody>
          </table>
        </div>
      </figure>

      <div className="flow">
        <div className="step">
          <div className="who">第一步 · 应用侧改一行</div>
          <h4>每次调用带上任务编号</h4>
          <p>
            会话开始时生成一个任务编号，之后这个会话里的每次模型调用都把它放进请求头。同时记下版本号：用的哪个模型、哪一版提示词。
          </p>
        </div>
        <div className="step">
          <div className="who">第二步 · 网关或 SDK</div>
          <h4>逐次记账</h4>
          <p>
            每次调用落一行：任务编号、模型、三段 token、耗时、状态码、平台返回的响应编号。失败和重试的调用同样落账。每天和平台账单对一次。
          </p>
        </div>
        <div className="step">
          <div className="who">第三步 · 业务系统回写</div>
          <h4>结果事件</h4>
          <p>
            订单系统、客服系统在发生这些事时发一条事件：办结、转人工、再次来访、人工改单、补偿。事件带订单号和时间，按订单号挂回任务。
          </p>
        </div>
        <div className="step">
          <div className="who">第四步 · 每日批处理</div>
          <h4>出数</h4>
          <p>
            按任务汇总模型费，按结果事件判定成败、计入人工，算出当日初报，并回头修正过去 7 天。每个汇总数都保留到任务、到调用的下钻路径。
          </p>
        </div>
      </div>

      <div className="schema">
        <div>
          <h4>调用表（每次模型调用一行）</h4>
          <dl>
            <dt>task_id, call_seq</dt>
            <dd>任务编号和调用序号，关联键</dd>
            <dt>model, release</dt>
            <dd>模型和应用版本号</dd>
            <dt>miss_tokens, hit_tokens, output_tokens</dt>
            <dd>未命中缓存的输入、命中缓存的输入、输出</dd>
            <dt>http_status, latency_ms, response_id</dt>
            <dd>状态码、耗时、平台返回的响应编号</dd>
            <dt>cost</dt>
            <dd>按当日价目表算出的实付</dd>
          </dl>
        </div>
        <div>
          <h4>任务表（每次客户来访一行）</h4>
          <dl>
            <dt>task_id, order_id, started_at</dt>
            <dd>任务编号、订单号、开始时间</dd>
            <dt>intent</dt>
            <dd>客户想办什么：退票、改签、行李</dd>
            <dt>ended_by</dt>
            <dd>怎么结束的：正常、转人工、超时、报错</dd>
            <dt>outcome, outcome_as_of</dt>
            <dd>当前判定的结果，以及判定所依据的截止日期</dd>
          </dl>
        </div>
        <div>
          <h4>结果事件表（业务系统回写）</h4>
          <dl>
            <dt>order_id, occurred_at</dt>
            <dd>订单号、发生时间</dd>
            <dt>kind</dt>
            <dd>办结、转人工、再次来访、人工改单、投诉、补偿</dd>
            <dt>handled_minutes</dt>
            <dd>人工处理时长，乘以单价得人工成本</dd>
            <dt>amount</dt>
            <dd>补偿或损失的金额</dd>
          </dl>
        </div>
      </div>

      <div className="prose block">
        <h3>四周能做到哪一步</h3>
        <ol>
          <li>
            <strong>第一周：把分子做实。</strong>接入记账，跑通每日对账。这一步不依赖业务系统，做完就能回答“账单上的钱花在了哪些任务上”。
          </li>
          <li>
            <strong>第二周：定下“办成”的判据。</strong>和业务方一起，把每类任务办成的标准写成可以用订单数据判断的规则，接通结果事件。这一步最花时间，也最不能省。
          </li>
          <li>
            <strong>第三周：出第一版终值。</strong>攒满一个归因窗口，得到第一个能和财务核对的“办成一单的全成本”，定下基线。
          </li>
          <li>
            <strong>第四周：做第一次对比。</strong>拿一个改动（换模型、改提示词、调缓存前缀）放小流量，用终值判断值不值。
          </li>
        </ol>
        <h3>站在平台一侧，能帮客户省掉的工作</h3>
        <ul>
          <li>选型时给客户看的对比表，从“每百万 token 多少钱”换成“在你的任务上，办成一单多少钱”。这次实测的三个模型就是这样一张表。</li>
          <li>帮客户把缓存用好：系统提示和工具定义放在前面并保持稳定，会变的内容放在后面。这次实测里它决定了实付是标价估算的几分之一。</li>
          <li>一个建议：费用明细如果能按请求头里的自定义标签（任务编号、业务线、版本号）汇总，客户就不用自己维护一套计价逻辑，对账也从“按模型”细到“按业务”。</li>
          <li>不在这次实测范围内、但值得放进同一个公式一起算的：不要求实时的任务走批量接口（部分模型半价），简单的任务分流给更小的模型。每一项都看它动的是分子的哪一块、会不会连带动到成功率。</li>
        </ul>
      </div>
    </section>
  );
}
