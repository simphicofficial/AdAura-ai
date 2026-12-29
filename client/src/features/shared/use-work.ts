"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState, useTransition } from "react";
import type { WorkStatus } from "./job-actions";

const CHECK_MS = 2_000;
/** While live updates arrive, checks only catch what they might miss. */
const CHECK_LIVE_MS = 15_000;
const CHECK_SLOW_MS = 10_000;
const SLOW_AFTER_MS = 90_000;
const STOP_AFTER_MS = 15 * 60_000;
const RECONNECT_MS = 30_000;
/** One failed check is not worth a message. */
const LOST_AFTER = 2;

export type Work = {
  state: Exclude<WorkStatus, "done">;
  /** It has run for longer than usual. */
  slow: boolean;
  /** The last checks did not get through. */
  lost: boolean;
  /** Checking has ended without a result; `again` starts it once more. */
  stopped: boolean;
  again: () => void;
};

/**
 * Follows work in the background and refreshes the page when it ends, so the server component renders
 * the result. The API's progress events (D24) only say when to look: `check` reads the actual state, so a
 * repeated, late or missed event cannot show anything wrong. Without a stream, it looks at intervals.
 */
export function useWork(check: () => Promise<WorkStatus | null>): Work {
  const router = useRouter();
  const [round, setRound] = useState(0);
  const [state, setState] = useState<Work["state"]>("running");
  const [slow, setSlow] = useState(false);
  const [lost, setLost] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const read = useEffectEvent(() => check().catch(() => null));
  const isRefreshing = useEffectEvent(() => refreshing);

  useEffect(() => {
    const started = Date.now();
    let ended = false;
    let live = false;
    let looking = false;
    let lookAgain = false;
    let misses = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let source: EventSource | undefined;

    async function look() {
      clearTimeout(timer);
      if (looking) {
        lookAgain = true;
        return;
      }
      // A check or a second refresh would cut off the one that is loading the result, on a slow connection for ever.
      if (isRefreshing()) {
        timer = setTimeout(look, CHECK_MS);
        return;
      }
      looking = true;
      const status = await read();
      looking = false;
      if (ended) return;
      misses = status ? 0 : misses + 1;
      setLost(misses >= LOST_AFTER);
      if (status === "done") startRefresh(() => router.refresh());
      else if (status) setState(status);
      const age = Date.now() - started;
      setSlow(age > SLOW_AFTER_MS);
      if (age > STOP_AFTER_MS) {
        end();
        setStopped(true);
        return;
      }
      // After "done" the page may show the next piece of work here, such as another website being read.
      const wait = live && status && status !== "done" ? CHECK_LIVE_MS : age > SLOW_AFTER_MS ? CHECK_SLOW_MS : CHECK_MS;
      timer = setTimeout(look, lookAgain ? 0 : wait);
      lookAgain = false;
    }

    function connect() {
      let last = 0;
      const stream = new EventSource("/live/events");
      source = stream;
      stream.onopen = () => {
        live = true;
        // The work may have moved on before the stream was open.
        void look();
      };
      stream.addEventListener("progress", (event) => {
        const id = Number(event.lastEventId);
        if (id <= last) return;
        last = id;
        void look();
      });
      stream.addEventListener("reset", () => {
        last = 0;
        void look();
      });
      stream.onerror = () => {
        if (live) {
          live = false;
          void look();
        }
        // The browser reconnects after a dropped connection, but not after a refusal.
        if (stream.readyState === EventSource.CLOSED) reconnect = setTimeout(connect, RECONNECT_MS);
      };
    }

    function wake() {
      if (document.visibilityState === "visible") void look();
    }

    function end() {
      ended = true;
      clearTimeout(timer);
      clearTimeout(reconnect);
      source?.close();
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    }

    connect();
    timer = setTimeout(look, CHECK_MS);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return end;
  }, [round, router]);

  return {
    state,
    slow,
    lost,
    stopped,
    again: () => {
      setStopped(false);
      setSlow(false);
      setRound(round + 1);
    },
  };
}
