import dataset from "@/data/accuracy-val5.json";

/** The validation sample of the fifth round: out-of-sample for model v6, later used to design v7. */
export function GET() {
  return Response.json(dataset, { headers: { "cache-control": "public, max-age=3600" } });
}
