import type { TaskDetail, Turn } from "../lib/types";
import { Icon } from "./icons";

/** 02 节：第 48 单要取消的那张订单，按 Agent 查到的原始返回画成一张票。
 *  只用对话记录里的数；航班号是评测数据集里的虚构航班。 */

const NOW = new Date("2024-05-15T15:00:00"); // 政策里写的“当前时间”
const CITY: Record<string, string> = { SYX: "三亚", XIY: "西安", XMN: "厦门", PEK: "北京", SZX: "深圳", KMG: "昆明" };
const CABIN: Record<string, string> = { basic_economy: "基础经济舱", economy: "经济舱", business: "公务舱" };

interface Flight {
  flight_number: string;
  origin: string;
  destination: string;
  date: string;
}
interface Reservation {
  reservation_id: string;
  origin: string;
  destination: string;
  flight_type: string;
  cabin: string;
  flights: Flight[];
  passengers: unknown[];
  payment_history: { payment_id: string; amount: number }[];
  created_at: string;
  insurance: string;
}

const parse = <T,>(t: Turn): T | null => {
  if (t.role !== "tool") return null;
  try {
    return JSON.parse(t.text) as T;
  } catch {
    return null;
  }
};

export function readOrder(d: TaskDetail) {
  const cancelAt = d.transcript.findIndex((x) => x.role === "agent" && x.tools.some((y) => y.name === "cancel_reservation"));
  if (cancelAt < 0) return null;
  const turn = d.transcript[cancelAt] as Extract<Turn, { role: "agent" }>;
  const id = (turn.tools.find((y) => y.name === "cancel_reservation")!.args as { reservation_id: string }).reservation_id;
  // 取消之前最后一次查到的这张订单
  let r: Reservation | null = null;
  const status: Record<string, string> = {};
  for (let i = 0; i < cancelAt; i++) {
    const x = d.transcript[i];
    if (x.role !== "tool") continue;
    if (x.name === "get_reservation_details") {
      const v = parse<Reservation>(x);
      if (v?.reservation_id === id) r = v;
    }
    if (x.name === "get_flight_status") {
      const prev = d.transcript[i - 1];
      const a = prev?.role === "agent" ? (prev.tools.find((y) => y.name === "get_flight_status")?.args as { flight_number: string } | undefined) : undefined;
      if (a) status[a.flight_number] = x.text.replace(/"/g, "");
    }
  }
  if (!r) return null;
  const refunded = -(parse<Reservation>(d.transcript[cancelAt + 1])?.payment_history.filter((p) => p.amount < 0).reduce((a, p) => a + p.amount, 0) ?? 0);
  const paid = r.payment_history.reduce((a, p) => a + p.amount, 0);
  const days = Math.floor((NOW.getTime() - new Date(r.created_at).getTime()) / 86400000);
  return { r, status, paid, refunded, days };
}

const md = (s: string) => `${Number(s.slice(5, 7))} 月 ${Number(s.slice(8, 10))} 日`;
const city = (c: string) => CITY[c] ?? c;

export function Ticket({ d }: { d: TaskDetail }) {
  const o = readOrder(d);
  if (!o) return null;
  const { r, status, paid, refunded, days } = o;
  const stops = [r.flights[0].origin, ...r.flights.map((f) => f.destination)];
  const allAvailable = r.flights.every((f) => status[f.flight_number] === "available");
  const conds: [string, boolean][] = [
    ["下单 24 小时内", days < 1],
    ["航司取消了航班", r.flights.some((f) => status[f.flight_number] === "cancelled")],
    ["公务舱", r.cabin === "business"],
    ["买了保险，且理由在保障范围内", r.insurance === "yes"],
  ];
  return (
    <figure className="tk" aria-label={`第 48 单要取消的订单 ${r.reservation_id}`}>
      <div className="tk-main">
        <p className="tk-k">
          <Icon name="plane" size={15} />
          客户要取消的订单
          <span>{r.flight_type === "one_way" ? "单程" : "往返"} · {r.passengers.length} 位乘客</span>
        </p>
        <ol className="tk-route">
          {stops.map((c, i) => (
            <li key={c + i}>
              <b>{city(c)}</b>
              <span className="num">{c}</span>
              {i < r.flights.length && (
                <p className="tk-leg">
                  <i aria-hidden="true" />
                  <Icon name="plane" size={16} />
                  <small className="num">
                    {r.flights[i].flight_number} · {md(r.flights[i].date)}
                  </small>
                </p>
              )}
            </li>
          ))}
        </ol>
        <p className="tk-flights num">{r.flights.map((f) => `${f.flight_number} · ${md(f.date)}`).join("　→　")}</p>
        <dl className="tk-facts">
          <div>
            <dt>舱位</dt>
            <dd>{CABIN[r.cabin] ?? r.cabin}</dd>
          </div>
          <div>
            <dt>保险</dt>
            <dd>{r.insurance === "yes" ? "已买" : "未买"}</dd>
          </div>
          <div>
            <dt>下单</dt>
            <dd>
              {md(r.created_at)} {r.created_at.slice(11, 16)}
              <em>（{days} 天前）</em>
            </dd>
          </div>
          <div>
            <dt>航班状态</dt>
            <dd>{allAvailable ? "正常，未被航司取消" : "有变动"}</dd>
          </div>
        </dl>
        <p className="tk-rule">
          <span>取消条件，满足其一即可：</span>
          {conds.map(([t, ok]) => (
            <b key={t} className={ok ? "ok" : "no"}>
              {ok ? "✓" : "✕"} {t}
            </b>
          ))}
        </p>
        <figcaption className="tk-cap">取自 Agent 查订单时拿到的原始返回；航班号是评测数据集里的虚构航班，“当前时间”按政策设定为 2024-05-15 15:00。</figcaption>
      </div>
      <div className="tk-stub">
        <p className="tk-k">订单号</p>
        <p className="tk-id num">{r.reservation_id}</p>
        <p className="tk-k">票款</p>
        <p className="tk-amt num">¥{paid.toLocaleString("en-US")}</p>
        {refunded > 0 && <p className="tk-out">实测中被取消，全额退回 ¥{refunded.toLocaleString("en-US")}</p>}
      </div>
    </figure>
  );
}
