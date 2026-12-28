"use client";

import { useState } from "react";
import { AskDialog } from "@/components/app/ask-dialog";
import type { Post, ScheduleLocal } from "@/features/campaigns/campaign-local";
import { addDays, today } from "./planner";

type Props = {
  schedule: ScheduleLocal;
  money: (amount: number) => string;
  /** Moves a post, and says whether it could be. Without it the calendar only shows. */
  onMove?: (post: Post, date: string, time: string) => boolean;
};

const locked = (post: Post) => post.now || post.state === "Posted" || post.state === "Cancelled";

/** The month's posts. Drag one to another day, or select it to set its date and time. */
export function PostingCalendar({ schedule, money, onMove }: Props) {
  const { posts, start, end, status } = schedule;
  const ended = status === "Ended";
  const firstMonth = posts.map((post) => post.date).sort()[0]?.slice(0, 7) ?? start.slice(0, 7);
  const [turned, setTurned] = useState<string | null>(null);
  // A new schedule may not reach the month that was open.
  const month = turned && turned >= firstMonth && turned <= end.slice(0, 7) ? turned : firstMonth;
  const [dragged, setDragged] = useState<Post | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [editing, setEditing] = useState<Post | null>(null);

  const first = new Date(`${month}-01T12:00Z`);
  const lead = (first.getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const cells = Array.from({ length: Math.ceil((length + lead) / 7) * 7 }, (_, i) => addDays(`${month}-01`, i - lead));
  const sorted = [...posts].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  function turn(step: number) {
    const next = new Date(first);
    next.setUTCMonth(first.getUTCMonth() + step);
    setTurned(next.toISOString().slice(0, 7));
  }
  function move(post: Post, date: string, time: string) {
    const moved = onMove?.(post, date, time) ?? false;
    if (moved) setTurned(date.slice(0, 7));
    return moved;
  }

  return (
    <section aria-labelledby="calendar-title" className="pub-card posting-calendar">
      <div className="pub-top">
        <h2 id="calendar-title">Posting calendar</h2>
        <div className="schedule-nav">
          <button type="button" className="pub-option" aria-label="Previous month" disabled={month <= firstMonth} onClick={() => turn(-1)}>
            ‹
          </button>
          <strong aria-live="polite">{first.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}</strong>
          <button type="button" className="pub-option" aria-label="Next month" disabled={month >= end.slice(0, 7)} onClick={() => turn(1)}>
            ›
          </button>
        </div>
      </div>
      <div className="schedule-legend">
        <span className="channel-fb">Facebook</span>
        <span className="channel-ig">Instagram</span>
        <p>Pakistan time</p>
      </div>
      <p>{ended ? "Campaign ended. Remaining posts were cancelled." : onMove ? "Drag a post to another day or select it to edit the date and time." : "An Owner or Editor can move posts."}</p>
      <div className="schedule-days">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((name) => (
          <strong key={name}>{name}</strong>
        ))}
        {cells.map((date) => {
          const outside = !date.startsWith(month);
          const open = Boolean(onMove) && !ended && date >= start && date <= end && date >= today();
          return (
            <div
              key={date}
              className={`schedule-day${outside ? " outside" : ""}${over === date ? " over" : ""}`}
              onDragOver={(event) => {
                if (!dragged || !open) return;
                event.preventDefault();
                setOver(date);
              }}
              onDragLeave={() => setOver(null)}
              onDrop={(event) => {
                event.preventDefault();
                if (dragged && open) move(dragged, date, dragged.time);
                setOver(null);
                setDragged(null);
              }}
            >
              <span>{Number(date.slice(-2))}</span>
              {!outside &&
                sorted
                  .filter((post) => post.date === date)
                  .map((post) => {
                    const time = post.now ? "Now" : post.time;
                    const label = `${post.platform} · ${post.state} · ${post.date} ${time} · ${money(post.amount)}`;
                    const still = !onMove || ended || locked(post);
                    return (
                      <button
                        key={post.id}
                        type="button"
                        title={label}
                        aria-label={label}
                        disabled={still}
                        draggable={!still}
                        data-state={post.state}
                        className={`post-chip ${post.platform === "Facebook" ? "channel-fb" : "channel-ig"}`}
                        onClick={() => setEditing(post)}
                        onDragStart={(event) => {
                          event.dataTransfer.setData("text/plain", label);
                          setDragged(post);
                        }}
                        onDragEnd={() => {
                          setDragged(null);
                          setOver(null);
                        }}
                      >
                        <strong>{post.platform === "Facebook" ? "FB" : "IG"}</strong>
                        <span>{time}</span>
                        <span>{money(post.amount)}</span>
                      </button>
                    );
                  })}
            </div>
          );
        })}
      </div>
      {editing && (
        <AskDialog
          title="Reschedule post"
          description={`${editing.platform} · ${money(editing.amount)} · Pakistan time`}
          fields={[
            { name: "date", label: "Date", type: "date", value: editing.date, min: start, max: end },
            { name: "time", label: "Time", type: "time", value: editing.time },
          ]}
          submit="Save time"
          onSubmit={({ date, time }) => {
            if (move(editing, date, time)) setEditing(null);
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}
