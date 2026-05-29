import type { Metadata } from "next";
import Link from "next/link";

import { DrawingUploadWizard } from "@/components/drawings/drawing-upload-wizard";
import { listRecentDrawingUploads } from "@/lib/repos/drawing-upload.repo";

export const metadata: Metadata = {
  title: "Uploads",
};

export default async function HomePage() {
  const uploads = await listRecentDrawingUploads({ limit: 12 });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4 md:p-6">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Fixture schedules</h2>
        <p className="text-sm text-muted-foreground">
          Upload architectural PDFs to extract lighting fixture schedules for review.
        </p>
      </div>

      <DrawingUploadWizard />

      {uploads.length > 0 ? (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-medium">Recent uploads</h3>
          <ul className="divide-y rounded-lg border">
            {uploads.map((upload) => (
              <li key={upload.id} className="flex items-center justify-between gap-4 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {upload.label ?? upload.originalFileName}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {upload.fixtureSchedule
                      ? "Committed"
                      : "In progress or awaiting review"}
                  </p>
                </div>
                <Link
                  href={`/${upload.id}/review`}
                  className="shrink-0 text-sm text-primary underline-offset-4 hover:underline"
                >
                  Open
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
