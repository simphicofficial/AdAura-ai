import { phaseField } from "./fields";

/** The API's field → the form's, where the names differ. */
const RENAMED: Record<string, string> = { "budget.amount_minor": "budget", "budget.kind": "budget_kind" };

/** Rules the API words for developers: by the last part of the field's name. */
const PLAIN: Record<string, string> = {
  hashtags: "Use at most 10 hashtags.",
  name: "Name the phase in at most 60 characters.",
  starts_on: "Choose a date.",
  ends_on: "Choose a date.",
  ads_per_week: "Between 1 and 14 ads a week.",
  allocation: "Enter this phase’s part of the budget.",
  budget: "Enter a budget.",
};

/** Rules about the plan as a whole, which no single field can show. */
const WHOLE: Record<string, string> = {
  phases: "The phases must cover every campaign day.",
  "phases.allocation": "The phase budgets do not add up to the planned spend.",
};

/**
 * A refused edit's reasons (FR-029), by form field and in the member's words. `invalid_plan` carries the
 * domain's own sentences; `invalid_input` carries the request model's, which are not meant for members.
 */
export function editErrors(code: string | undefined, errors: Record<string, string>) {
  const fields: Record<string, string> = {};
  const whole: string[] = [];
  for (const [key, message] of Object.entries(errors)) {
    const phase = key.match(/^phases\.(\d+)\.(\w+)$/);
    const name = phase ? phaseField(Number(phase[1]), phase[2] === "allocation_minor" ? "allocation" : phase[2]) : (RENAMED[key] ?? key);
    if (WHOLE[key]) whole.push(WHOLE[key]);
    else if (key === "brief") whole.push("Check that every date and amount is filled in.");
    else if (message === "Required.") fields[name] = "Fill in this field.";
    else fields[name] = code === "invalid_plan" ? message : (PLAIN[name.split(".").at(-1)!] ?? "Check this field.");
  }
  return { fields, whole };
}
