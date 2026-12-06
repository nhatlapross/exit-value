import dataset from "@/data/accuracy-val7.json";

/** The validation sample of the seventh round: out-of-sample for model v8, later used to design v9. */
export function GET() {
  return Response.json(dataset, { headers: { "cache-control": "public, max-age=3600" } });
}
