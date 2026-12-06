import dataset from "@/data/accuracy-val7a.json";

/** The first collection of the seventh round: 13 positions, cut short when the sampling ran out of new wallets. */
export function GET() {
  return Response.json(dataset, { headers: { "cache-control": "public, max-age=3600" } });
}
