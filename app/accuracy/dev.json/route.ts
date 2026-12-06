import dataset from "@/data/accuracy-dev.json";

/** The development sample of the first round: the positions model v2 was designed on. */
export function GET() {
  return Response.json(dataset, { headers: { "cache-control": "public, max-age=3600" } });
}
