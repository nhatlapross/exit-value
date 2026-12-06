import dataset from "@/data/accuracy-val4.json";

/** The validation sample of the fourth round: out-of-sample for model v5, later used to design v6. */
export function GET() {
  return Response.json(dataset, { headers: { "cache-control": "public, max-age=3600" } });
}
