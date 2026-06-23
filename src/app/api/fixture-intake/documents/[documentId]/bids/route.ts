import { NextResponse } from "next/server";

import { trimBidComparisonForTransport } from "@/lib/fixture-intake/bid-comparison-transport";
import {
  shouldResolveBidOem,
} from "@/lib/fixture-intake/bid-upload";
import { bidUploadFilesFromFormData } from "@/lib/fixture-intake/bid-upload-server";
import {
  getLocalBidComparison,
} from "@/lib/services/fixture-intake-local/bid-api.service";
import { LocalIntakeError } from "@/lib/services/fixture-intake-local/intake-api.service";
import {
  startFixtureIntakeRun,
} from "@/lib/services/fixture-intake-local/intake-run-orchestrator.service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  try {
    return Response.json(trimBidComparisonForTransport(await getLocalBidComparison(documentId)));
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Could not load bid comparison.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: "Bid upload payload could not be read." }, { status: 400 });
  }

  const files = await bidUploadFilesFromFormData(formData);
  if (files.length === 0) {
    return NextResponse.json({ error: "Bid PDF, CSV, TSV, ZIP, or folder is required." }, { status: 400 });
  }
  const resolveOem = shouldResolveBidOem(formData);
  try {
    const started = await startFixtureIntakeRun({
      targetKind: "bid",
      mode: "intake",
      projectDocumentId: documentId,
      files,
      resolveOem,
    });
    if (!started.document) {
      throw new Error("Bid run did not create a bid document.");
    }
    const pendingBidDocument = {
      document: started.document,
      fixtures: [],
      warnings: [],
    };
    const comparison = await getLocalBidComparison(documentId);
    return Response.json(
      {
        run: started.run,
        runId: started.run.id,
        bidDocument: pendingBidDocument,
        bidDocuments: [pendingBidDocument],
        uploads: [
          {
            filename: bidPackageUploadLabel(files),
            status: "uploaded",
            bidDocument: pendingBidDocument,
            specFindResults: [],
            modelConfigureResults: [],
          },
        ],
        failedUploads: 0,
        comparison: trimBidComparisonForTransport(comparison),
      },
      { status: 202 }
    );
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Bid upload failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

function bidPackageUploadLabel(files: File[]): string {
  if (files.length === 1) return files[0]?.name ?? "Bid package";
  const commonFolder = commonFolderPrefix(files.map((file) => file.name));
  return commonFolder ? `${commonFolder} bid package` : `${files.length} bid files`;
}

function commonFolderPrefix(names: string[]): string | null {
  const folders = names
    .map((name) => name.replace(/\\/g, "/").split("/").slice(0, -1).join("/"))
    .filter(Boolean);
  if (folders.length === 0) return null;
  const [first] = folders;
  if (!first) return null;
  return folders.every((folder) => folder === first) ? first : null;
}
