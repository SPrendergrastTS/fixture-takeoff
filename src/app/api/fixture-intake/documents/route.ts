import {
  listLocalIntakeDocumentsFast,
  listLocalIntakeDocumentSummariesFast,
} from "@/lib/services/fixture-intake-local/intake-read.service";

export async function GET(req: Request) {
  const url = new URL(req.url);
  if (url.searchParams.get("summary") === "1") {
    return Response.json(await listLocalIntakeDocumentSummariesFast());
  }
  return Response.json(await listLocalIntakeDocumentsFast());
}
