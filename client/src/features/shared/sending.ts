import { unstable_rethrow } from "next/navigation";
import type { ActionState } from "@/server/actions";

/** What a form held when it was sent, without React's own fields. */
export function formValues(form: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of form.entries()) if (typeof value === "string" && !key.startsWith("$")) values[key] = value;
  return values;
}

/**
 * Wraps a server action for `useActionState`. The browser may not reach AdAura at all, for example offline:
 * then the form says so and nothing typed is lost, and it keeps its Idempotency-Key, so that a repeat is safe.
 */
export function sending<State extends ActionState>(
  action: (previous: State, form: FormData) => Promise<State>,
  keep?: (previous: State, form: FormData) => Partial<State>,
) {
  return async (previous: State, form: FormData): Promise<State> => {
    try {
      return await action(previous, form);
    } catch (error) {
      unstable_rethrow(error);
      return {
        status: "error",
        code: "unreachable",
        message: "AdAura could not be reached. Check your connection and try again.",
        nextKey: String(form.get("idempotency_key") ?? ""),
        values: formValues(form),
        ...keep?.(previous, form),
      } as State;
    }
  };
}
