/**
 * Stored-file download. Public reads are dangerous because uploads are scoped to the org —
 * defense-in-depth via Clerk's `auth.protect()` on top of proxy.ts. Cache header is
 * `private` so CDNs cannot return a previously fetched response to a different signed-in
 * user.
 */
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

import { loadStoredFileForDownload } from "@/lib/services/stored-file.service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ fileId: string }> }
) {
  await auth.protect();

  const { fileId } = await context.params;
  const file = await loadStoredFileForDownload(fileId);
  if (!file) {
    return new NextResponse("Not found", { status: 404 });
  }

  return new NextResponse(new Uint8Array(file.bytes), {
    status: 200,
    headers: {
      "Content-Type": file.mimeType,
      "Cache-Control": "private, max-age=86400",
    },
  });
}
