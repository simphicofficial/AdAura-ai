"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import type { CommandResult } from "./command";
import type { StepError } from "./step-rail";

/** Refusals that mean this screen was out of date. The page has been read again by the time they show. */
const CHANGED = new Set(["stale_revision", "stale_version", "stale_approval", "already_decided", "fitting_stale", "set_stale", "already_approved", "already_archived"]);

export type CommandError = StepError & Pick<Extract<CommandResult, { ok: false }>, "fields" | "findings"> & { name: string };

function errorOf(name: string, result: Extract<CommandResult, { ok: false }>): CommandError {
  const { code, fields, findings } = result;
  const text = CHANGED.has(code)
    ? "This changed since you opened it. The latest is shown now. Check it and try again."
    : code === "quote_changed"
      ? "The price changed. The new price is shown now. Check it before you continue."
      : result.message;
  return { name, text, code, fields, findings };
}

/**
 * Sends the commands of a photo or ad step, one at a time. A repeat of the same command after an unknown
 * outcome carries the same key, so it cannot act or charge twice; any other try gets a new one.
 * `running` names the command in progress until its result is on the screen.
 */
export function useCommand() {
  const router = useRouter();
  const keys = useRef(new Map<string, string>());
  const [pending, start] = useTransition();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<CommandError | null>(null);

  function run(command: string, payload: unknown, send: (key: string) => Promise<CommandResult>, done?: () => void) {
    if (pending) return;
    const signature = command + JSON.stringify(payload);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setName(command);
    setError(null);
    start(async () => {
      let result: CommandResult;
      try {
        result = await send(key);
      } catch (thrown) {
        unstable_rethrow(thrown);
        result = { ok: false, code: "unreachable", message: "AdAura could not be reached. Check your connection and try again.", repeat: true, fields: {}, findings: [] };
      }
      if (result.ok || !result.repeat) keys.current.delete(signature);
      start(() => {
        if (result.ok) done?.();
        else setError(errorOf(command, result));
        // Without a session the page would load again in full and lose what was typed in it (D80).
        if (result.ok || result.code !== "session_missing") router.refresh();
      });
    });
  }

  return { run, running: pending ? name : null, error, clear: () => setError(null) };
}
