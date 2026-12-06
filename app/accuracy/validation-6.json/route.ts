import dataset from "@/data/accuracy-val6.json";

/** The validation sample of the sixth round: out-of-sample for model v7, later used to design v8. */
export function GET() {
  return Response.json(dataset, { headers: { "cache-control": "public, max-age=3600" } });
}
