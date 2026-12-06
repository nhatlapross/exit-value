import dataset from "@/data/accuracy-val1.json";

/** The validation sample of the first round: out-of-sample for model v2, later used to design v3. */
export function GET() {
  return Response.json(dataset, { headers: { "cache-control": "public, max-age=3600" } });
}
