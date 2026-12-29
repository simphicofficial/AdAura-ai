"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { daysLabel, formatDay } from "@/features/shared/format";
import { Fragment, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { AddOccasionForm } from "./forms";
import { monthCells, monthLabel, regionNames, shiftMonth } from "./month";
import { holidays, nice, offset, samplePosts, suggestions, weekOf, type EventDay, type Post } from "./calendar-model";
import { PlanCampaignLink } from "./plan-campaign-link";
import { TimingPanel } from "./timing-panel";

type CalendarProps = {
  initialRange?: string;
  month: string;
  today: string;
  demo?: boolean;
  events: EventDay[];
  /** The business's own campaigns; they arrive after the calendar itself. */
  campaigns?: Promise<Post[]>;
  selectedDate?: string;
  /** The occasion a notice or email leads to: its timing plan opens at once. */
  opened?: string;
  region: string;
  timezone: string;
  canEdit: boolean;
  idempotencyKey?: string;
};

function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className="ca-dialog" aria-label={title} onCancel={close}>
    <div className="ca-row"><small>{title}</small><button className="cm-link" onClick={close}>Close</button></div>
    {children}
  </dialog>;
}

const demoStatuses = ["All statuses", "Scheduled", "Posted", "Paused", "Planned"];
const campaignStatuses = ["All statuses", "Planned", "Scheduled", "Active", "Paused", "Completed"];

/** What a small label says: the demo's channel and time, or how far a campaign is. */
const slot = (post: Post) => post.time ? "FB " + post.time : post.status;

function Photo({ post }: { post: Post }) {
  if (!post.image) return <div className="ca-placeholder"><strong>{post.name.slice(0, 1)}</strong></div>;
  return <Image src={post.image} className="ca-photo" alt="" width={320} height={400} draggable={false} unoptimized />;
}

function Badge({ post }: { post: Post }) {
  return <span className={post.time ? "ca-badge ca-FB" : "ca-badge"}>{slot(post)}</span>;
}

export function HybridCalendar({ initialRange = "Month", month, today, region, timezone, selectedDate, opened, canEdit, idempotencyKey, events, campaigns, demo = false }: CalendarProps) {
  const router = useRouter();
  const [date, setDate] = useState(demo ? offset(today, 1) :
    [selectedDate, today].find(d => d?.startsWith(month)) ?? month + "-01");
  const [active, setActive] = useState("");
  const [range, setRange] = useState(initialRange);
  const [status, setStatus] = useState("All statuses");
  const [market, setMarket] = useState(region);
  const [posts, setPosts] = useState(() => demo ? samplePosts(today) : []);
  const [custom, setCustom] = useState<(EventDay & { region: string })[]>([]);
  const [modal, setModal] = useState<"day" | "add" | "move" | "campaign" | "timing" | null>(opened ? "timing" : null);
  const [timed, setTimed] = useState(opened);
  const [draft, setDraft] = useState<Post>();
  const [warning, setWarning] = useState("");
  const [over, setOver] = useState("");
  useEffect(() => {
    let shown = true;
    void campaigns?.then(found => { if (shown) setPosts(found); });
    return () => { shown = false; };
  }, [campaigns]);
  const viewMonth = demo ? date.slice(0,7) : month;
  const cells = monthCells(viewMonth);
  const week = weekOf(date);
  const dates = range === "Week" ? week : cells.filter(cell => cell.inMonth).map(cell => cell.date);
  const visible = posts.filter(p => dates.includes(p.date) &&
    (status === "All statuses" || status === p.status)).sort((a,b) => (a.date+(a.time ?? "")).localeCompare(b.date+(b.time ?? "")));
  const occasions = demo ? [...holidays(viewMonth, market), ...custom.filter(e => e.region === market)] : events;
  const on = (d: string) => visible.filter(p => p.date === d);
  const holiday = (d: string) => occasions.filter(e => e.date === d);
  const selected = on(date);
  const post = selected.find(p => p.id === active) ?? selected[0];
  const tips = suggestions(posts, visible);
  const heading = range === "Week" ? nice(week[0]) + " – " + nice(week[6]) : monthLabel(viewMonth);
  const timing = events.find(e => e.id === timed)?.occasion;
  const next = [...occasions.map(e => ({ id: e.id, date: e.date, name: e.name })), ...visible]
    .filter(e => e.date > date).sort((a,b) => a.date.localeCompare(b.date)).slice(0,3);
  const count = selected.length + (demo ? " post" : " campaign") + (selected.length === 1 ? "" : "s");
  const conflict = (p: Post) => Boolean(p.time) && posts.some(other => other.id !== p.id && other.date === p.date && other.time === p.time);
  const url = (d: string, r = market) => "/occasions?month=" + d.slice(0,7) + "&region=" + r + "&day=" + d + "&range=" + range;

  function open(d: string, id = "") {
    if (!demo && !cells.some(cell => cell.date === d)) return router.push(url(d), { scroll: false });
    setDate(d);
    setActive(id);
    if (range === "Agenda" || window.innerWidth <= 1140) setModal("day");
  }

  function move(p: Post, d = p.date, time = p.time) {
    if (!demo || !canEdit || p.status !== "Scheduled") return;
    setDraft({ ...p, date: d, time });
    setWarning("");
    setModal("move");
  }

  function target(d: string, time?: string) {
    const key = d + (time ?? "");
    return {
      onDragOver(e: DragEvent) { if (demo && canEdit) { e.preventDefault(); setOver(key); } },
      onDragLeave() { setOver(""); },
      onDrop(e: DragEvent) {
        e.preventDefault();
        setOver("");
        const item = posts.find(p => p.id === e.dataTransfer.getData("application/x-adaura-post"));
        if (item) move(item, d, time);
      },
    };
  }

  function chip(p: Post, agenda = false) {
    const label = [p.name, p.time && "Facebook", p.time, p.status].filter(Boolean).join(" · ");
    return <button key={p.id} className={agenda ? "ca-item" : p.time ? "ca-chip ca-FB" : "ca-chip"}
      title={label} aria-label={label} onClick={() => open(p.date, p.id)}
      draggable={demo && canEdit && p.status === "Scheduled"} onDragEnd={() => setOver("")}
      onDragStart={e => e.dataTransfer.setData("application/x-adaura-post", p.id)}>
      {range !== "Week" && <Photo post={p} />}
      {agenda ? <span className="ca-desc text-left"><span className="ca-row"><Badge post={p} />{p.status}</span>
        <strong>{p.name}</strong>{p.product}</span> :
        <><strong>{conflict(p) && "! "}{slot(p)}</strong><span>{p.name}</span></>}
    </button>;
  }

  function occasion(e: EventDay) {
    return <button key={e.id} className="ca-occasion" title={e.name} onClick={() => open(e.date)}>{e.name}</button>;
  }

  function nav(delta: number, label: string, icon: string) {
    const next = delta === 0 ? today : range === "Week" ? offset(date, delta * 7) : shiftMonth(viewMonth, delta) + "-01";
    return <a href={demo ? "?demo=1" : url(next)} aria-label={label} className="ca-btn" onClick={e => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      if (demo || next.startsWith(month)) setDate(next);
      else router.push(url(next), { scroll: false });
    }}>{icon}</a>;
  }

  const add = canEdit && <button className="ca-btn" aria-label="Add occasion on selected date" onClick={() => setModal("add")}>＋ Add occasion</button>;
  const details = <section className="ca-panel ca-details">
    <div className="ca-row"><h2>{nice(date)}</h2><small>{count}</small></div>
    {selected.length > 1 && <div className="ca-choices">{selected.map(p =>
      <button key={p.id} className="ca-choice" aria-pressed={post === p} onClick={() => setActive(p.id)}>
        <Badge post={p} /><span>{p.name}</span>
      </button>)}</div>}
    {post && <>
      <div className="ca-preview"><Photo post={post} /></div>
      <div className="ca-row"><strong>{post.time ? "Facebook · " + post.time + " PKT" : "Campaign"}</strong><small>{post.status}</small></div>
      <div className="ca-desc"><h2>{post.name}</h2><p>{post.product}</p></div>
      {conflict(post) && <p className="ca-warning">Another post is scheduled at this time.</p>}
      <div className="ca-actions">
        {demo && canEdit && post.status === "Scheduled" && <button className="cm-primary" onClick={() => move(post)}>Reschedule</button>}
        {demo ? <button className="cm-link" onClick={() => setModal("campaign")}>Open campaign →</button> :
          <Link className="cm-link" href={"/campaigns/" + post.id}>Open campaign →</Link>}
      </div>
    </>}
    {holiday(date).map(e => <div className="ca-event" key={e.id}>
      <strong>{e.name}</strong>
      {e.occasion && <>
        <p>{daysLabel(e.occasion.days_remaining)}{e.occasion.timing && " · Start " + formatDay(e.occasion.timing.suggested_start)}
          {e.occasion.source === "estimate" && " · Estimated date"}</p>
        {canEdit && e.occasion.timing && <PlanCampaignLink occasion={e.occasion} className="cm-link" />}
        <button className="cm-link text-left" aria-label={"Timing plan for " + e.name}
          onClick={() => { setTimed(e.id); setModal("timing"); }}>Timing plan →</button>
      </>}
      {demo && canEdit && custom.some(c => c.id === e.id) &&
        <button className="cm-link" onClick={() => setCustom(custom.filter(c => c.id !== e.id))}>Remove sample</button>}
    </div>)}
    {!post && !holiday(date).length && <p>{demo ? "No posts or occasions on this day." : "No campaigns or occasions on this day."}</p>}
    {!post && next.length > 0 && <>
      <small>{next.every(e => e.date.startsWith(viewMonth)) ? "Next in this period" : "Coming up"}</small>
      {next.map(e =>
        <button key={e.id} className="ca-choice" onClick={() => open(e.date)}><span className="ca-badge">{nice(e.date)}</span><span>{e.name}</span></button>)}
    </>}
    {add}
  </section>;

  const times = [...new Set(["09:00", "11:00", "13:00", "16:00", "19:00", "21:00", ...visible.flatMap(p => p.time ?? [])])].sort();
  const agenda = dates.filter(d => on(d).length || holiday(d).length);
  return <div className="ca ca-e">
    <header>
      <div><small>{demo ? "Demo workspace" : "Marketing workspace"}</small><h1>Campaign <em>calendar.</em></h1></div>
      <div className="cm-actions">
        <Link className="cm-link" href={demo ? "/occasions" : "/occasions?demo=1"}>{demo ? "My calendar" : "Sample calendar"}</Link>
        {canEdit && <button className="cm-primary" onClick={() => setModal("add")}><span aria-hidden>＋ </span><span>Add occasion</span></button>}
      </div>
    </header>
    <div className="ca-tools">
      <div className="ca-nav">
        {nav(-1, range === "Week" ? "Previous week" : "Previous month", "‹")}
        {nav(1, range === "Week" ? "Next week" : "Next month", "›")}
        <h2>{heading}</h2>{nav(0, "Today", "Today")}
      </div>
      <div className="ca-filters">
        <select aria-label={demo ? "Post status" : "Campaign status"} value={status} onChange={e => setStatus(e.target.value)}>
          {(demo ? demoStatuses : campaignStatuses).map(s => <option key={s}>{s}</option>)}
        </select>
        <select aria-label="Show occasions for" value={market} onChange={e => {
          if (demo) setMarket(e.target.value);
          else router.push(url(date, e.target.value), { scroll: false });
        }}>
          {Object.entries(regionNames).map(([code,name]) => <option key={code} value={code}>{name}</option>)}
        </select>
        <select aria-label="Calendar range" value={range} onChange={e => setRange(e.target.value)}>
          {["Month","Week","Agenda"].map(r => <option key={r}>{r}</option>)}
        </select>
      </div>
    </div>
    <div className="ca-content">
      <div className={range === "Agenda" ? "" : "ca-split"}>
        <section className="ca-panel ca-board">
          <div className="ca-row">
            <div className="ca-key"><span>{demo ? "Facebook" : "Campaign"}</span><span className="ca-hol">Occasion</span></div>
            <p>{timezone === "Asia/Karachi" ? "Pakistan time · PKT" : timezone}</p>
          </div>
          {range === "Month" && <div role="table" aria-label={heading} className="ca-days">
            <div role="row">{["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(n => <div role="columnheader" key={n}>{n}</div>)}</div>
            {Array.from({ length: cells.length / 7 }, (_, i) => <div role="row" key={i}>
              {cells.slice(i*7,i*7+7).map(({date:d,inMonth}) => <div key={d} role="cell" aria-current={today === d ? "date" : undefined}
                className={["ca-cell", !inMonth && "ca-muted", date === d && "ca-selected", today === d && "ca-today", over === d && "ca-over"].filter(Boolean).join(" ")}
                {...target(d)} onClick={e => { if (e.target === e.currentTarget) open(d); }}>
                <button className="ca-date" title={nice(d)} onClick={() => open(d)}>{Number(d.slice(-2))}</button>
                {holiday(d).map(occasion)}
                {on(d).slice(0,2).map(p => chip(p))}
                {on(d).length > 2 && <button className="cm-link" onClick={() => open(d)}>+{on(d).length-2} more</button>}
              </div>)}
            </div>)}
          </div>}
          {range === "Week" && <div className="ca-scroll"><div className="ca-week">
            <small>{demo ? "PKT" : "Time"}</small>{week.map(d => <button className="ca-date" key={d} onClick={() => open(d)}>{nice(d)}</button>)}
            <p>All day</p>{week.map(d => <div className="ca-slot" key={d}>{holiday(d).map(occasion)}{on(d).filter(p => !p.time).map(p => chip(p))}</div>)}
            {times.map(t => <Fragment key={t}><p>{t}</p>{week.map(d =>
              <div key={d} className={"ca-slot" + (over === d+t ? " ca-over" : "")} {...target(d,t)}>
                {on(d).filter(p => p.time === t).map(p => chip(p))}
              </div>)}</Fragment>)}
          </div></div>}
          {range === "Agenda" && <div className="ca-agenda">
            {!agenda.length && <h2>{demo ? "No matching posts" : "No campaigns or occasions this month"}</h2>}
            {agenda.map(d => <section key={d} className="ca-group" {...target(d)}>
              <div className="ca-row"><h2>{nice(d)}</h2>{canEdit && <button className="ca-btn" aria-label={"Add occasion for " + d} onClick={() => { setDate(d); setModal("add"); }}>+</button>}</div>
              {holiday(d).map(occasion)}{on(d).map(p => chip(p,true))}
            </section>)}
          </div>}
          <p>{demo && !canEdit ? "Select a post to preview it." : demo ? "Select a post to preview it or drag it to reschedule. “!” marks a time conflict." : "Select a campaign or occasion to see its details."}</p>
        </section>
        {range !== "Agenda" && details}
      </div>
      {demo && range !== "Agenda" && <section className="ca-panel ca-suggestions">
        <div className="ca-row"><h2>Suggested times</h2><small>Demo</small></div>
        <p>Review suggested changes before saving. All times are in PKT.</p>
        {tips.map(t => <div className="ca-tip" key={t.post.id}>
          <small>{t.conflict ? "Timing conflict" : "Alternative slot"}</small><strong>{t.post.name}</strong>
          <p>{nice(t.post.date)} · Facebook</p>
          <div className="ca-row"><strong>{t.post.time} → {t.time}</strong>{canEdit && <button className="cm-link" onClick={() => move(t.post,t.post.date,t.time)}>Review</button>}</div>
        </div>)}
        {!tips.length && <p>No upcoming posts to adjust in this period.</p>}
      </section>}
    </div>
    {modal === "day" && <Modal title="Day details" close={() => setModal(null)}>{details}</Modal>}
    {modal === "timing" && timing && <Modal title="Your timing plan" close={() => setModal(null)}>
      <TimingPanel occasion={timing} region={region} canEdit={canEdit} />
    </Modal>}
    {modal === "campaign" && post && <Modal title="Sample campaign" close={() => setModal(null)}>
      <h2>{post.name}</h2><p>{post.product}</p>
      {posts.filter(p => p.name === post.name).map(p => <div key={p.id} className="ca-row py-2"><strong>{nice(p.date)}</strong><Badge post={p}/>{p.status}</div>)}
    </Modal>}
    {modal === "add" && canEdit && <Modal title={demo ? "Add sample occasion" : "New occasion"} close={() => setModal(null)}>
      {demo ? <form className="grid gap-4 mt-4" onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const day = String(data.get("date"));
        setCustom([...custom, { id: crypto.randomUUID(), date: day, region: market, name: String(data.get("name")) }]);
        setDate(day);
        setModal(null);
      }}>
        <label>Occasion name<input name="name" required maxLength={80} pattern=".*[^ ].*" /></label>
        <label>Date<input name="date" type="date" defaultValue={date} required /></label>
        <p>Sample changes last until you leave the calendar.</p>
        <button className="cm-primary">Save occasion</button>
      </form> : idempotencyKey && <AddOccasionForm idempotencyKey={idempotencyKey} date={date} onSaved={() => setModal(null)} />}
    </Modal>}
    {modal === "move" && draft && canEdit && <Modal title="Reschedule post" close={() => setModal(null)}>
      <form className="grid gap-4 mt-4" onSubmit={e => {
        e.preventDefault();
        if (draft.date + "T" + draft.time <= new Date(Date.now()+18000000).toISOString().slice(0,16)) return setWarning("Choose a future time.");
        if (conflict(draft)) return setWarning("There is already a post at this time.");
        setPosts(posts.map(p => p.id === draft.id ? draft : p));
        setDate(draft.date);
        setActive(draft.id);
        setModal(null);
      }}>
        <strong>{draft.name} · Facebook</strong>
        <label>Date<input type="date" required min={today} value={draft.date} onChange={e => setDraft({...draft,date:e.target.value})} /></label>
        <label>Time (PKT)<input type="time" required value={draft.time} onChange={e => setDraft({...draft,time:e.target.value})} /></label>
        {warning && <p role="alert">{warning}</p>}
        <p>Only this demo changes. No posts will be sent.</p>
        <button className="cm-primary">Save changes</button>
      </form>
    </Modal>}
  </div>;
}
