import dataset from "@/data/accuracy-val3.json";

/** The validation sample of the third round: out-of-sample for model v4, later used to design v5 (market prices added afterwards, see its `backfill` note). */
export function GET() {
  return Response.json(dataset, { headers: { "cache-control": "public, max-age=3600" } });
}
