import { useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * False in the server's HTML, true once React handles events. Use it to keep a control disabled
 * while its click or chosen file would be lost.
 */
export const useHydrated = () => useSyncExternalStore(never, () => true, () => false);
