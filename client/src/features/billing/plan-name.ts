/** Paddle's test catalog marks its names for the team; the pages already say that payments are in test mode. */
const TEST_LABEL = /^SANDBOX TEST\s*-?\s*/;

/** A plan or top-up as a customer reads it: "SANDBOX TEST - Growth" is "Growth". */
export const planName = (name: string) => name.replace(TEST_LABEL, "");
