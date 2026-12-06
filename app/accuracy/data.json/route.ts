import dataset from "@/data/accuracy.json";

/** The validation sample behind the accuracy page, as saved by scripts/accuracy-run.ts. */
export function GET() {
  return Response.json(dataset, { headers: { "cache-control": "public, max-age=3600" } });
}
