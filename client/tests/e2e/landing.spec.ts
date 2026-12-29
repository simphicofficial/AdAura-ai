import { expect, test } from "@playwright/test";

// FR-128, D73: the landing page offers the catalogue's plans and the custom one. Runs with or without Clerk keys.
test("the landing page shows two priced plans and a custom one, with Growth recommended", async ({ page }) => {
  await page.goto("/#pricing");
  const card = (name: string) => page.getByRole("article", { name: `${name} plan` });
  await expect(card("Starter")).toContainText("USD 19 / month");
  await expect(card("Growth")).toContainText("Recommended");
  await expect(card("Growth")).toHaveClass("featured");
  await expect(card("Scale")).toContainText("Custom");
  await expect(card("Scale")).not.toContainText("/ month");
  for (const name of ["Starter", "Growth", "Scale"])
    await expect(card(name).getByRole("link", { name: `Get started with ${name}` })).toHaveAttribute("href", "/sign-up");
});
