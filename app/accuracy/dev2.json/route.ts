import dataset from "@/data/accuracy-dev2.json";

/** The development sample of the second round: the positions model v3 was designed on. */
export function GET() {
  return Response.json(dataset, { headers: { "cache-control": "public, max-age=3600" } });
}
