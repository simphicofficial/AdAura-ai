import "server-only";

import createClient from "openapi-fetch";
import type { paths } from "./api-schema";

export function getApiClient() {
  return createClient<paths>({
    baseUrl: process.env.ADAURA_API_ORIGIN ?? "http://127.0.0.1:8000",
    cache: "no-store",
  });
}
