import { readFile, writeFile } from "node:fs/promises";
import openapiTS, { astToString } from "openapi-typescript";

const contract = new URL("../openapi.json", import.meta.url);
const output = new URL("../src/server/api-schema.d.ts", import.meta.url);
const declaration = astToString(await openapiTS(contract));
const contents = "// Generated from openapi.json by pnpm api:generate.\n" + declaration;

if (process.argv.includes("--check")) {
  const current = await readFile(output, "utf8");
  if (current.replaceAll("\r\n", "\n") !== contents) {
    throw new Error("API types are stale. Run pnpm api:generate in client/.");
  }
} else {
  await writeFile(output, contents);
}
