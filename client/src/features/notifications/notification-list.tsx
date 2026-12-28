"use client";

import { PageSkeleton } from "@/components/app/skeletons";
import Image from "next/image";
import Link from "next/link";
import { useRef, useState } from "react";
import { notices, type Notice } from "@/features/preview/sample";
import { useDemoInbox } from "./use-demo-inbox";

const paths = {
  check: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M8 12l3 3 5-6",
  trend: "M4 6l7 7 3-3 6 7m-6 0h6v-6",
  date: "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M3 10h18M8 3v4m8-4v4M8 14h1m4 0h1m-6 3h1",
  account: "M9 15l6-6m-4-2 2-2a4.25 4.25 0 0 1 6 6l-2 2m-4 4-2 2a4.25 4.25 0 0 1-6-6l2-2",
  image: "M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M3 17l6-6 4 4 3-3 5 5M15 8h.5",
  bolt: "M14 2 4 14h7l-1 8 10-12h-7z",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
};

function Glyph({ name }: { name: keyof typeof paths }) {
  return <span className="ix-icon" aria-hidden="true">
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  </span>;
}

const categories = ["All", "Approvals", "Results", "Schedule", "Account"];
const days = ["Today", "Yesterday", "Earlier"];

export function NotificationList() {
  const { unread, mark, key } = useDemoInbox();
  if (!key) return <PageSkeleton label="Loading notifications…" stats={3} layout="table" />;
  return <Timeline key={key} unread={unread} mark={mark} />;
}

function Timeline({ unread, mark }: Pick<ReturnType<typeof useDemoInbox>, "unread" | "mark">) {
  const [category, setCategory] = useState("All");
  const [query, setQuery] = useState("");
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [selected, setSelected] = useState<Notice | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const matches = notices.filter(n => (!onlyUnread || unread.has(n.id)) &&
    [n.subject, n.title, n.category, n.body].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const byCategory = (name: string) => matches.filter(n => name === "All" || n.category === name);
  const list = byCategory(category);

  function show(n: Notice, button: HTMLButtonElement) {
    trigger.current = button;
    setSelected(n);
    mark(n.id);
    dialog.current?.showModal();
  }

  return (
    <div className="ix ix-b">
      <header>
        <div>
          <small aria-live="polite">Demo inbox · {unread.size} unread</small>
          <h1>Your <em>inbox.</em></h1>
        </div>
        <button className="cm-primary" disabled={!unread.size} onClick={() => mark()}>Mark all read</button>
      </header>
      <div className="ix-tools">
        <div className="ix-cats" role="group" aria-label="Notification category">
          {categories.map(name => (
            <button key={name} className="ix-cat" aria-pressed={category === name} onClick={() => setCategory(name)}>
              {name}<span>{byCategory(name).length}</span>
            </button>
          ))}
        </div>
        <select aria-label="Notification category" value={category} onChange={e => setCategory(e.target.value)} className="ix-picker">
          {categories.map(name => <option value={name} key={name}>{name === "All" ? "All notifications" : name} ({byCategory(name).length})</option>)}
        </select>
        <label className="ix-search">
          <Glyph name="search" />
          <input type="search" placeholder="Search inbox" aria-label="Search inbox" value={query} onChange={e => setQuery(e.target.value)} />
        </label>
        <button ref={toggle} className="ix-filter" aria-pressed={onlyUnread} onClick={() => setOnlyUnread(!onlyUnread)}>Unread</button>
      </div>
      {!list.length ? (
        <section className="ix-panel ix-empty">
          <Glyph name="check" />
          <h2>{onlyUnread && !unread.size ? "You’re all caught up" : "No matching notifications"}</h2>
          <button className="cm-link" onClick={() => {
            setQuery(""); setOnlyUnread(false); setCategory("All"); toggle.current?.focus();
          }}>Show all notifications</button>
        </section>
      ) : (
        <div className="ix-timeline">
          {days.map(day => {
            const group = list.filter(n => n.group === day);
            if (!group.length) return null;
            return (
              <section className="ix-panel" key={day}>
                <div className="ix-row"><h2>{day}</h2><p>{group.length} {group.length === 1 ? "update" : "updates"}</p></div>
                {group.map(n => (
                  <button className="ix-event" key={n.id} aria-haspopup="dialog" onClick={e => show(n, e.currentTarget)}>
                    <span className="ix-time">{n.time}</span>
                    <Glyph name={n.glyph} />
                    <span className="ix-copy">
                      <span className="ix-meta">
                        <small>{n.category}</small>
                        <span className="ix-dot" hidden={!unread.has(n.id)}><span className="sr-only">Unread</span></span>
                      </span>
                      <strong>{n.title}</strong>
                      <span className="ix-subject">{n.subject}</span>
                      <span className="ix-body">{n.body}</span>
                    </span>
                    {n.photo && <Image className="ix-thumb" src={n.photo} width={84} height={100} alt="" unoptimized />}
                    <span className="ix-chevron" aria-hidden="true">›</span>
                  </button>
                ))}
              </section>
            );
          })}
        </div>
      )}
      <dialog className="ix-modal" ref={dialog} aria-label={selected?.title ?? "Notification"} onClose={() => {
        setSelected(null);
        (trigger.current?.isConnected ? trigger.current : toggle.current)?.focus({ preventScroll: true });
      }}>
        <div className="ix-row"><small>Notification</small><button className="cm-link" onClick={() => dialog.current?.close()}>Close</button></div>
        {selected && (
          <div className="ix-panel ix-detail">
            <div className="ix-row">
              <small>{selected.category}</small>
              <button className="cm-link" onClick={() => {
                mark(selected.id, !unread.has(selected.id)); dialog.current?.close();
              }}>{unread.has(selected.id) ? "Mark as read" : "Mark as unread"}</button>
            </div>
            <div className="ix-copy"><h2>{selected.title}</h2><p>{selected.subject} · {selected.time}</p></div>
            {selected.photo ? <Image src={selected.photo} alt={selected.subject} width={460} height={240} className="ix-photo" unoptimized />
              : <div className="ix-symbol"><Glyph name={selected.glyph} /><strong>{selected.subject}</strong></div>}
            <p>{selected.body}</p>
            <div className="ix-facts">
              {selected.facts.map(([label, value]) => <div className="ix-row" key={label}><p>{label}</p><strong>{value}</strong></div>)}
            </div>
            <Link className="cm-primary" href={selected.href}>{selected.action} →</Link>
          </div>
        )}
      </dialog>
    </div>
  );
}
