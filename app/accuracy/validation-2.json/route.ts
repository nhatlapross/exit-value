import dataset from "@/data/accuracy-val2.json";

/** The validation sample of the second round: out-of-sample for model v3, later used to design v4 (trade fits and prices added afterwards, see its `backfill` note). */
export function GET() {
  return Response.json(dataset, { headers: { "cache-control": "public, max-age=3600" } });
}
