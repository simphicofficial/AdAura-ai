"use client";

import Link from "next/link";
import { startTransition, useOptimistic, useRef, useState } from "react";
import { markRead } from "./actions";
import { categories, days, type Notice } from "./notices";

const paths = {
  check: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M8 12l3 3 5-6",
  date: "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M3 10h18M8 3v4m8-4v4M8 14h1m4 0h1m-6 3h1",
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

/** A member's own notifications (FR-126). Opening one marks it as read. */
export function NotificationList({ notices }: { notices: Notice[] }) {
  // Shown as read at once, and unread again by itself when it could not be saved.
  const [unread, showRead] = useOptimistic(
    new Set(notices.filter(n => n.unread).map(n => n.id)),
    (current, ids: string[]) => new Set([...current].filter(id => !ids.includes(id))),
  );
  const [problem, setProblem] = useState("");
  const [category, setCategory] = useState("All");
  const [query, setQuery] = useState("");
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [selected, setSelected] = useState<Notice | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const matches = notices.filter(n => (!onlyUnread || unread.has(n.id)) &&
    [n.subject, n.title, n.category, n.body].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  function mark(ids: string[]) {
    if (!ids.length) return;
    startTransition(async () => {
      showRead(ids);
      const result = await markRead(ids);
      setProblem(result.status === "saved" ? "" : (result.message ?? "This could not be saved. Try again."));
    });
  }

  const byCategory = (name: string) => matches.filter(n => name === "All" || n.category === name);
  const list = byCategory(category);

  function show(n: Notice, button: HTMLButtonElement) {
    trigger.current = button;
    setSelected(n);
    if (unread.has(n.id)) mark([n.id]);
    dialog.current?.showModal();
  }

  return (
    <div className="ix ix-b">
      <header>
        <div>
          <small aria-live="polite">Notifications · {unread.size} unread</small>
          <h1>Your <em>inbox.</em></h1>
        </div>
        <button className="cm-primary" disabled={!unread.size} onClick={() => mark([...unread])}>Mark all read</button>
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
      {problem && <p role="alert">{problem}</p>}
      {!notices.length ? (
        <section className="ix-panel ix-empty">
          <Glyph name="check" />
          <h2>Nothing here yet</h2>
          <p>We will tell you here when your plans, photos and ads are ready, and when an occasion is coming up.</p>
        </section>
      ) : !list.length ? (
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
                    <span className="ix-chevron" aria-hidden="true">›</span>
                  </button>
                ))}
              </section>
            );
          })}
        </div>
      )}
      <p className="ix-more">Showing your newest updates. <Link className="cm-link" href="/organization#emails">Choose which emails you get →</Link></p>
      <dialog className="ix-modal" ref={dialog} aria-label={selected?.title ?? "Notification"} onClose={() => {
        setSelected(null);
        (trigger.current?.isConnected ? trigger.current : toggle.current)?.focus({ preventScroll: true });
      }}>
        <div className="ix-row"><small>Notification</small><button className="cm-link" onClick={() => dialog.current?.close()}>Close</button></div>
        {selected && (
          <div className="ix-panel ix-detail">
            <small>{selected.category}</small>
            <div className="ix-copy"><h2>{selected.title}</h2><p>{selected.subject} · {selected.time}</p></div>
            <div className="ix-symbol"><Glyph name={selected.glyph} /><strong>{selected.subject}</strong></div>
            {selected.body && <p>{selected.body}</p>}
            <div className="ix-facts">
              <div className="ix-row"><p>Received</p><strong>{selected.received}</strong></div>
            </div>
            <Link className="cm-primary" href={selected.href}>{selected.action} →</Link>
          </div>
        )}
      </dialog>
    </div>
  );
}
