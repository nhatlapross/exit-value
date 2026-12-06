import dataset from "@/data/accuracy-run1.json";

/** The first study (model v1 estimates as recorded at the time, before inputs were stored). */
export function GET() {
  return Response.json(dataset, { headers: { "cache-control": "public, max-age=3600" } });
}
