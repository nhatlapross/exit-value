import dataset from "@/data/accuracy-val8.json";

/** The validation sample of the eighth round: out-of-sample for model v9, later used to check v10 before its own round. */
export function GET() {
  return Response.json(dataset, { headers: { "cache-control": "public, max-age=3600" } });
}
