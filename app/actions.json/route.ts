import { ACTION_HEADERS } from "@/lib/server/blink";

/** Solana Actions discovery file: maps Blink URLs to the Actions API. */
export function GET() {
  return Response.json({ rules: [{ pathPattern: "/api/actions/**", apiPath: "/api/actions/**" }] }, { headers: ACTION_HEADERS });
}

export function OPTIONS() {
  return new Response(null, { headers: ACTION_HEADERS });
}
