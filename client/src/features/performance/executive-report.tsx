"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { campaigns, date, day, exportReport, format, labels, metrics, number, platforms, primary, records, sum, type Metric, type Sample } from "./report-data";

function Trend({ rows, metric, onMetric }: { rows: Sample[]; metric: Metric; onMetric: (m: Metric) => void }) {
  const [group, setGroup] = useState("Daily");
  const [cursor, setCursor] = useState<number>();
  const buckets = new Map<number, Sample[]>();
  for (const row of rows) {
    const i = row.offset;
    const key = group === "Daily" ? i : group === "Monthly" ? day(i).getUTCMonth() : Math.floor((i + 3) / 7);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(row);
  }
  const points = [...buckets.values()].reverse().map(bucket => {
    const offsets = bucket.map(row => row.offset);
    const first = Math.max(...offsets);
    const last = Math.min(...offsets);
    return { tick: date(first), label: date(first) + (first === last ? "" : " – " + date(last)), value: sum(bucket)[metric] };
  });
  const peak = Math.max(1, ...points.map(p => p.value));
  const unit = 10 ** (Math.floor(Math.log10(peak)) - 1);
  const max = Math.ceil(peak * 1.06 / (4 * unit)) * 4 * unit;
  const end = points.length - 1;
  const x = (i: number) => end ? 600 * i / end : 300;
  const y = (i: number) => 170 * (1 - points[i].value / max);
  const path = end ? "M" + points.map((_, i) => x(i) + "," + y(i)).join(" L") : "M0," + y(0) + " H600";
  const index = Math.min(end, cursor ?? end);
  const reading = points[index].label + " · " + format(metric, points[index].value);
  const count = Math.min(points.length, 7);
  return (
    <section className="pa-panel">
      <div className="pa-row">
        <h2>Performance trend</h2>
        <div className="pa-pickers">
          <select aria-label="Chart metric" value={metric} onChange={e => onMetric(e.target.value as Metric)}>
            {metrics.map(m => <option key={m} value={m}>{labels[m]}</option>)}
          </select>
          <select aria-label="Grouping" value={group} onChange={e => { setGroup(e.target.value); setCursor(undefined); }}>
            {["Daily", "Weekly", "Monthly"].map(g => <option key={g}>{g}</option>)}
          </select>
        </div>
      </div>
      <div className="pa-row"><small>{labels[metric]}</small><strong>{reading}</strong></div>
      <div className="pa-graph">
        <div className="pa-scale">{[1, .75, .5, .25, 0].map(n => <p key={n}>{format(metric, max * n)}</p>)}</div>
        <div className="pa-plot">
          <svg viewBox="0 0 600 170" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id="trend-tint" x2="0" y2="1">
              <stop stopColor="#f2500f" stopOpacity=".23" /><stop offset="1" stopColor="#fff2eb" stopOpacity=".1" />
            </linearGradient></defs>
            <path fill="url(#trend-tint)" d={path + " L600 170 L0 170Z"} />
            <path fill="none" stroke="var(--crimson-carrot)" strokeWidth="3" strokeLinejoin="round" vectorEffect="non-scaling-stroke" d={path} />
          </svg>
          <div className="pa-dot" style={{ left: x(index) / 6 + "%", top: y(index) / 1.7 + "%" }} />
          <input type="range" min={0} max={end} value={index} aria-label={"Explore " + labels[metric]} aria-valuetext={reading}
            onChange={e => setCursor(Number(e.target.value))}
            onPointerMove={e => {
              if (e.pointerType === "mouse") setCursor(Math.max(0, Math.round(e.nativeEvent.offsetX / e.currentTarget.clientWidth * end)));
            }} />
        </div>
        <div className="pa-ticks">
          {Array.from({ length: count }, (_, i) => {
            const pos = count === 1 ? 0 : Math.round(i * end / (count - 1));
            return <p key={pos} style={{ left: x(pos) / 6 + "%" }}>{points[pos].tick}</p>;
          })}
        </div>
      </div>
    </section>
  );
}

function Bar({ percent }: { percent: number }) {
  return <div className="pa-track"><div className="pa-fill" style={{ width: percent + "%" }} /></div>;
}

function Mix({ rows }: { rows: Sample[] }) {
  const total = sum(rows);
  return (
    <section className="pa-panel">
      <div className="pa-row"><h2>Platform mix</h2><small>Click share</small></div>
      {platforms.map(platform => {
        const matches = rows.filter(r => r.platform === platform);
        if (!matches.length) return null;
        const stats = sum(matches);
        const share = total.clicks ? stats.clicks * 100 / total.clicks : 0;
        return <div key={platform} className="pa-break">
          <div className="pa-row"><strong>{platform}</strong><strong>{share.toFixed(1)}%</strong></div>
          <Bar percent={share} />
          <div className="pa-row"><p>{number(stats.clicks)} clicks</p><p>{format("roas", stats.roas)} ROAS</p></div>
        </div>;
      })}
      <div className="pa-totals">
        <div className="pa-row"><p>Impressions</p><strong>{number(total.views)}</strong></div>
        <div className="pa-row"><p>Estimated reach</p><strong>{number(total.reach)}</strong></div>
      </div>
    </section>
  );
}

function Breakdown({ rows }: { rows: Sample[] }) {
  const [order, setOrder] = useState("-spend");
  const desc = order.startsWith("-");
  const sort = order.replace("-", "") as Metric;
  const items = campaigns.flatMap(campaign => platforms.flatMap(platform => {
    const subset = rows.filter(r => r.campaign === campaign && r.platform === platform);
    return subset.length ? [{ campaign, platform, ...sum(subset) }] : [];
  })).sort((a,b) => (a[sort] - b[sort]) * (desc ? -1 : 1));
  return (
    <section className="pa-panel">
      <div className="pa-row">
        <h2>Campaign breakdown</h2>
        <select aria-label="Sort campaigns" className="pa-order" value={order} onChange={e => setOrder(e.target.value)}>
          {primary.flatMap(m => ["-", ""].map(sign =>
            <option key={sign + m} value={sign + m}>{labels[m]} {sign ? "↓" : "↑"}</option>))}
        </select>
      </div>
      <div className="pa-table">
        <div className="pa-line pa-head">
          <p>Campaign / Platform</p>
          {primary.map(m => <button key={m} className="cm-link" onClick={() => setOrder((sort === m && desc ? "" : "-") + m)}>
            {m === "ctr" ? "CTR" : labels[m]}{sort === m && (desc ? " ↓" : " ↑")}
          </button>)}
        </div>
        {items.map(item => (
          <div key={item.campaign.id + item.platform} className="pa-line">
            <div className="pa-name">
              <Image src={item.campaign.image} alt="" width={42} height={50} unoptimized className="pa-thumb" />
              <div><strong>{item.campaign.name}</strong><p>{item.platform}</p></div>
            </div>
            {primary.map(m => <div key={m} className="pa-cell">
              <p>{labels[m]}</p><strong aria-label={labels[m] + " " + format(m, item[m])}>{format(m, item[m])}</strong>
            </div>)}
          </div>
        ))}
      </div>
    </section>
  );
}

function Weekdays({ rows }: { rows: Sample[] }) {
  const ranking = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((name, i) => {
    const subset = rows.filter(r => day(r.offset).getUTCDay() === i);
    return { name, clicks: sum(subset).clicks / new Set(subset.map(r => r.offset)).size };
  }).sort((a, b) => b.clicks - a.clicks);
  return <section className="pa-panel">
    <h2>Best days for clicks</h2><p>Average clicks by weekday</p>
    {ranking.map(d => <div key={d.name} className="pa-day">
      <p>{d.name}</p><Bar percent={100 * d.clicks / ranking[0].clicks} /><strong>{number(d.clicks)}</strong>
    </div>)}
  </section>;
}

function Calculator({ clicks }: { clicks: number }) {
  const [rate, setRate] = useState("2");
  const [order, setOrder] = useState("3500");
  const revenue = clicks * Math.min(100, Math.max(0, Number(rate))) * Math.min(1e9, Math.max(0, Number(order))) / 100;
  return <section className="pa-panel">
    <h2>Revenue calculator</h2><p>Estimate revenue from {number(clicks)} clicks.</p>
    <div className="pa-row">
      <label>Conversion rate (%)<input type="number" min={0} max={100} step="any" value={rate} onChange={e => setRate(e.target.value)} /></label>
      <label>Average order (PKR)<input type="number" min={0} max={1e9} value={order} onChange={e => setOrder(e.target.value)} /></label>
    </div>
    <small>Estimated revenue</small><h2 aria-live="polite">{format("revenue", revenue)}</h2>
  </section>;
}

export function ExecutiveReport({ state, initialCampaign }: { state: string; initialCampaign?: string }) {
  const [campaign, setCampaign] = useState(state === "empty" ? "empty" : initialCampaign ?? "");
  const [platform, setPlatform] = useState("");
  const [period, setPeriod] = useState(7);
  const [metric, setMetric] = useState<Metric>("clicks");
  const rows = records.filter(r => r.offset < period && (!campaign || r.campaign.id === campaign) && (!platform || r.platform === platform));
  const total = sum(rows);
  return (
    <div className="pa">
      <header>
        <div><small>Analytics · Sample data</small><h1>Campaign <em>performance.</em></h1></div>
        <div className="cm-actions">
          <button className="pa-outline" disabled={!rows.length} onClick={() => window.print()}>Print / PDF</button>
          <button className="cm-primary" disabled={!rows.length} onClick={() => exportReport(rows)}>Export CSV ↓</button>
        </div>
      </header>
      <div className="pa-controls">
        <select aria-label="Campaign" value={campaign} onChange={e => setCampaign(e.target.value)}>
          <option value="">All sample campaigns</option>
          {campaigns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          {!rows.length && <option value={campaign}>No sample results</option>}
        </select>
        <select aria-label="Platform" value={platform} onChange={e => setPlatform(e.target.value)}>
          <option value="">Both platforms</option>
          {platforms.map(p => <option key={p}>{p}</option>)}
        </select>
        <select aria-label="Report period" value={period} onChange={e => setPeriod(Number(e.target.value))}>
          {[7, 30, 90].map(n => <option key={n} value={n}>Last {n} days</option>)}
        </select>
        <p>{date(period - 1)} – {date(0)} 2026</p>
      </div>
      {state === "stale" && <p role="status">Meta is unavailable. Showing the last saved sample report.</p>}
      <div className="pa-content">
        {rows.length ? <>
          <div className="pa-stats">
            {primary.map(m => <button key={m} className="pa-stat" aria-pressed={metric === m} onClick={() => setMetric(m)}>
              <p>{labels[m]}</p><strong>{format(m, total[m])}</strong>
            </button>)}
          </div>
          <div className="pa-split">
            <Trend rows={rows} metric={metric} onMetric={setMetric} />
            <Mix rows={rows} />
          </div>
          <Breakdown rows={rows} />
          <div className="pa-pair"><Weekdays rows={rows} /><Calculator clicks={total.clicks} /></div>
          <p>Illustrative report · Reach is estimated across placements. Recommendations use sample results and internal targets. No live competitor or Meta data is connected.</p>
        </> : <section className="pa-panel">
          <h2>No results yet</h2><p>This prototype has no live analytics for your campaign.</p>
          <button className="cm-link" onClick={() => setCampaign("")}>Explore sample campaigns →</button>
        </section>}
      </div>
      <div className="pa-footer"><Link className="cm-link" href={"/performance?view=details&state=" + state}>Detailed analysis and estimates →</Link></div>
    </div>
  );
}
