const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** For IDs that come from an address or a browser, before they are sent on to the API. */
export const isUuid = (value: string) => UUID.test(value);
