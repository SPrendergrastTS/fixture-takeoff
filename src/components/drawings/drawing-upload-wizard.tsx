"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2Icon, UploadIcon } from "lucide-react";

type UploadDrawingApiResult =
  | { ok: true; drawingUploadId: string; extractionRunId: string }
  | { ok: false; error: string };

import {
  DrawingPdfDropzone,
  fileForUpload,
  type StagedDrawingPdf,
} from "@/components/drawings/drawing-pdf-dropzone";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { MAX_DRAWING_PDF_BYTES } from "@/schemas/fixtureSchedule";

export function DrawingUploadWizard() {
  const router = useRouter();
  const [stagedFiles, setStagedFiles] = React.useState<StagedDrawingPdf[]>([]);
  const [pending, setPending] = React.useState(false);

  const maxMb = Math.round(MAX_DRAWING_PDF_BYTES / (1024 * 1024));
  const canSubmit = stagedFiles.length > 0 && !pending;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;

    setPending(true);
    let firstUploadId: string | null = null;
    let uploaded = 0;

    try {
      for (const staged of stagedFiles) {
        const formData = new FormData();
        formData.set("file", fileForUpload(staged));

        const response = await fetch("/api/upload", {
          method: "POST",
          body: formData,
          credentials: "same-origin",
        });
        const res = (await response.json()) as UploadDrawingApiResult;
        if (!response.ok || !res.ok) {
          toast.error(!res.ok ? res.error : "Upload failed.");
          setPending(false);
          return;
        }
        if (!firstUploadId) firstUploadId = res.drawingUploadId;
        uploaded += 1;
      }

      if (uploaded > 1) {
        toast.success(`Uploaded ${uploaded} drawings`, {
          description: "Opening review for the first file.",
        });
      } else {
        toast.success("Drawing uploaded", {
          description: "AI takeoff in progress…",
        });
      }
      router.push(`/${firstUploadId}/review`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed.");
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Upload architectural drawing</CardTitle>
        <CardDescription>
          Drop one or more PDF drawing sets (up to {maxMb}MB each). We extract lighting fixture
          schedule rows for your review before saving.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-6">
          <DrawingPdfDropzone
            files={stagedFiles}
            onChange={setStagedFiles}
            disabled={pending}
          />

          <Button type="submit" disabled={!canSubmit} className="w-fit">
            {pending ? (
              <>
                <Loader2Icon className="mr-2 size-4 animate-spin" />
                Uploading…
              </>
            ) : (
              <>
                <UploadIcon className="mr-2 size-4" />
                {stagedFiles.length > 1
                  ? `Upload ${stagedFiles.length} and extract`
                  : "Upload and extract"}
              </>
            )}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
