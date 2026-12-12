import { expect, type Locator } from "@playwright/test";

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Pick an option in one of AdAura's themed dropdowns (a Radix Select, not a native <select>):
 * open it from its labelled trigger, then click the option whose name starts with `label`.
 */
export async function choose(field: Locator, label: string) {
  await field.click();
  await field.page().getByRole("option", { name: new RegExp(`^${escape(label)}`) }).click();
  await expect(field).toContainText(label);
}

/** The hidden native select that carries a themed dropdown's posted value. */
export function postedValue(field: Locator) {
  return field.locator('xpath=ancestor::*[@data-slot="native-select-wrapper"][1]//select[@name]');
}
