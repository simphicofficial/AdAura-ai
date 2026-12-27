/**
 * Clerk's organization changes finish without an error when the browser is offline, so a change
 * counts as made only if the browser was online before and after it.
 */
export async function whileOnline<T>(change: () => Promise<T>): Promise<T> {
  const check = () => {
    if (!navigator.onLine) throw new Error("offline");
  };
  check();
  const result = await change();
  check();
  return result;
}
