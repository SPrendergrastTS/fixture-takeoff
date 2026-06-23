"use client";

import * as React from "react";
import { FileIcon, Loader2Icon, Trash2Icon, UploadIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { useCurrentReturnTo } from "@/hooks/use-current-return-to";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import type { FixtureAttachedFile, IntakeDocument } from "@/lib/fixture-intake/types";
import { encodeFixtureIdForUrl } from "@/lib/fixture-intake/fixture-paths";
import {
  resolveSpecFindSpecSheetDisplayUrl,
  specFindSpecSheetOpenUrl,
} from "@/lib/services/spec-searcher/order-code-builder";
import type { SpecFindResult } from "@/lib/services/spec-searcher/types";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatUploadedAt(iso: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function fileTypeBadgeLabel(filename: string, contentType?: string | null): string {
  const extension = filename.split(".").pop()?.toLowerCase();
  if (extension === "pdf" || contentType === "application/pdf") return "PDF";
  if (
    extension === "xlsx" ||
    contentType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    return "XLSX";
  }
  if (extension === "xlsm") return "XLSM";
  if (extension === "png" || contentType === "image/png") return "PNG";
  if (extension === "jpg" || extension === "jpeg" || contentType === "image/jpeg") return "JPG";
  if (extension) return extension.toUpperCase();
  return "File";
}

function filenameFromUrl(url: string): string | null {
  try {
    const lastSegment = decodeURIComponent(new URL(url).pathname).split("/").filter(Boolean).pop();
    if (!lastSegment) return null;
    const withoutExt = lastSegment.replace(/\.[a-z0-9]{2,5}$/i, "");
    const readable = withoutExt.replace(/[-_+]+/g, " ").trim();
    return readable.length >= 3 ? readable : null;
  } catch {
    return null;
  }
}

function specSheetDisplayTitle(
  specFindResult: SpecFindResult | null,
  specSheetUrl: string
): string {
  const pageTitle = specFindResult?.fetchedSource?.title?.trim();
  if (pageTitle && pageTitle.length <= 100) {
    return pageTitle;
  }

  const guide = specFindResult?.orderingGuidePreview;
  const productLabel = guide?.productFamily?.trim() || guide?.baseModel?.trim();
  if (productLabel) {
    return `${productLabel} spec sheet`;
  }

  const manufacturer = specFindResult?.manufacturer?.trim();
  if (manufacturer) {
    return `${manufacturer} OEM spec sheet`;
  }

  const filename = filenameFromUrl(specSheetUrl);
  if (filename) return filename;

  return "OEM spec sheet";
}

export function FixtureFilesTab({
  fixtureId,
  sourceDocument,
  specFindResult,
}: {
  fixtureId: string;
  sourceDocument: IntakeDocument | null;
  specFindResult: SpecFindResult | null;
}) {
  const [files, setFiles] = React.useState<FixtureAttachedFile[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isUploading, setIsUploading] = React.useState(false);
  const [deletingFileId, setDeletingFileId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const returnTo = useCurrentReturnTo();

  const specSheetUrl = resolveSpecFindSpecSheetDisplayUrl(specFindResult);
  const specSheetHref = specFindSpecSheetOpenUrl(specFindResult, { returnTo });
  const visibleFiles = React.useMemo(
    () => files.filter((file) => file.id !== specFindResult?.savedSpecSheetFileId),
    [files, specFindResult?.savedSpecSheetFileId]
  );

  const loadFiles = React.useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/fixture-intake/fixtures/${encodeFixtureIdForUrl(fixtureId)}/files`
      );
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const payload = (await response.json()) as { files: FixtureAttachedFile[] };
      setFiles(payload.files);
    } catch (loadError) {
      const message =
        loadError instanceof Error ? loadError.message : "Could not load fixture files.";
      setError(message);
      setFiles([]);
    } finally {
      setIsLoading(false);
    }
  }, [fixtureId]);

  React.useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  async function handleUpload(fileList: FileList | null) {
    if (!fileList?.length) return;

    setIsUploading(true);
    setError(null);
    try {
      for (const file of [...fileList]) {
        const formData = new FormData();
        formData.set("file", file);
        const response = await fetch(
          `/api/fixture-intake/fixtures/${encodeFixtureIdForUrl(fixtureId)}/files`,
          {
          method: "POST",
          body: formData,
        });
        if (!response.ok) {
          throw new Error(await readErrorMessage(response));
        }
      }
      await loadFiles();
    } catch (uploadError) {
      const message =
        uploadError instanceof Error ? uploadError.message : "Could not upload file.";
      setError(message);
    } finally {
      setIsUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function handleDelete(fileId: string) {
    setDeletingFileId(fileId);
    setError(null);
    try {
      const response = await fetch(
        `/api/fixture-intake/fixtures/${encodeFixtureIdForUrl(fixtureId)}/files/${fileId}`,
        { method: "DELETE" }
      );
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      setFiles((current) => current.filter((file) => file.id !== fileId));
    } catch (deleteError) {
      const message =
        deleteError instanceof Error ? deleteError.message : "Could not delete file.";
      setError(message);
    } finally {
      setDeletingFileId(null);
    }
  }

  const hasAnyFiles = Boolean(sourceDocument || specSheetUrl || visibleFiles.length > 0);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Store reference files for this fixture.
        </p>
        <div>
          <input
            ref={inputRef}
            type="file"
            multiple
            className="sr-only"
            onChange={(event) => void handleUpload(event.target.files)}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isUploading}
            onClick={() => inputRef.current?.click()}
          >
            {isUploading ? <Loader2Icon className="animate-spin" /> : <UploadIcon />}
            Upload
          </Button>
        </div>
      </div>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" />
          Loading files…
        </div>
      ) : !hasAnyFiles ? (
        <p className="text-sm text-muted-foreground">No files stored for this fixture yet.</p>
      ) : (
        <ItemGroup>
          {sourceDocument ? (
            <Item variant="outline" size="sm">
              <ItemMedia variant="icon">
                <FileIcon />
              </ItemMedia>
              <ItemContent className="min-w-0">
                <ItemTitle className="w-full min-w-0 truncate">{sourceDocument.filename}</ItemTitle>
              </ItemContent>
              <ItemActions>
                <Badge variant="secondary">Source</Badge>
                <Button
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  render={
                    <a
                      href={`/api/fixture-intake/documents/${sourceDocument.id}/download`}
                      download={sourceDocument.filename}
                    />
                  }
                >
                  Download
                </Button>
              </ItemActions>
            </Item>
          ) : null}

          {specSheetUrl ? (
            <Item variant="outline" size="sm">
              <ItemMedia variant="icon">
                <FileIcon />
              </ItemMedia>
              <ItemContent className="min-w-0">
                <ItemTitle className="w-full min-w-0 truncate">
                  {specSheetDisplayTitle(specFindResult, specSheetUrl)}
                </ItemTitle>
              </ItemContent>
              <ItemActions>
                <Badge variant="secondary">
                  {specFindResult?.savedSpecSheetUrl ? "Saved spec" : "Spec find"}
                </Badge>
                <a
                  href={specSheetHref ?? specSheetUrl ?? "#"}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Open
                </a>
              </ItemActions>
            </Item>
          ) : null}

          {visibleFiles.map((file) => (
            <Item key={file.id} variant="outline" size="sm">
              <ItemMedia variant="icon">
                <FileIcon />
              </ItemMedia>
              <ItemContent className="min-w-0">
                <ItemTitle className="w-full min-w-0 truncate">{file.filename}</ItemTitle>
                <ItemDescription>
                  {formatFileSize(file.size)} · {formatUploadedAt(file.uploadedAt)}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Badge variant="secondary">
                  {fileTypeBadgeLabel(file.filename, file.contentType)}
                </Badge>
                <Button
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  render={
                    <a
                      href={`/api/fixture-intake/fixtures/${encodeFixtureIdForUrl(fixtureId)}/files/${file.id}`}
                      download={file.filename}
                    />
                  }
                >
                  Download
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={deletingFileId === file.id}
                  onClick={() => void handleDelete(file.id)}
                  aria-label={`Delete ${file.filename}`}
                >
                  {deletingFileId === file.id ? (
                    <Loader2Icon className="animate-spin" />
                  ) : (
                    <Trash2Icon />
                  )}
                </Button>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}
    </div>
  );
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { error?: string };
    return payload.error || response.statusText || "Request failed.";
  } catch {
    return response.statusText || "Request failed.";
  }
}
