"use client";

import * as React from "react";
import { FileTextIcon, PencilIcon, Trash2Icon, UploadIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { MAX_DRAWING_PDF_BYTES } from "@/schemas/fixtureSchedule";

export type StagedDrawingPdf = {
  id: string;
  file: File;
  displayName: string;
};

function isPdfFile(file: File): boolean {
  if (file.type === "application/pdf") return true;
  return /\.pdf$/i.test(file.name);
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function newId(): string {
  return `pdf_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function DrawingPdfDropzone({
  files,
  onChange,
  disabled,
  maxBytes = MAX_DRAWING_PDF_BYTES,
}: {
  files: StagedDrawingPdf[];
  onChange: (files: StagedDrawingPdf[]) => void;
  disabled?: boolean;
  maxBytes?: number;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);

  const maxMb = Math.round(maxBytes / (1024 * 1024));

  function addFiles(incoming: FileList | File[]) {
    setError(null);
    const next = [...files];
    for (const file of Array.from(incoming)) {
      if (!isPdfFile(file)) {
        setError(`"${file.name}" is not a PDF.`);
        continue;
      }
      if (file.size > maxBytes) {
        setError(`"${file.name}" exceeds ${maxMb}MB.`);
        continue;
      }
      next.push({
        id: newId(),
        file,
        displayName: file.name,
      });
    }
    onChange(next);
  }

  function removeFile(id: string) {
    onChange(files.filter((f) => f.id !== id));
    if (editingId === id) setEditingId(null);
  }

  function updateDisplayName(id: string, displayName: string) {
    onChange(
      files.map((f) => (f.id === id ? { ...f, displayName: displayName.trim() || f.file.name } : f))
    );
  }

  function ensurePdfExtension(name: string): string {
    const trimmed = name.trim();
    if (!trimmed) return "drawing.pdf";
    return /\.pdf$/i.test(trimmed) ? trimmed : `${trimmed}.pdf`;
  }

  return (
    <section className="flex flex-col gap-3">
      <Label>PDF drawing</Label>

      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        disabled={disabled}
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) addFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {files.length > 0 ? (
        <ul className="flex flex-col gap-2 rounded-lg border bg-muted/15 p-2">
          {files.map((staged) => {
            const isEditing = editingId === staged.id;
            const fullName = ensurePdfExtension(staged.displayName);
            return (
              <li
                key={staged.id}
                className="flex flex-col gap-2 rounded-md border bg-card px-3 py-2 sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    {isEditing ? (
                      <Input
                        autoFocus
                        defaultValue={staged.displayName.replace(/\.pdf$/i, "")}
                        disabled={disabled}
                        className="h-8 text-sm"
                        onBlur={(e) => {
                          updateDisplayName(staged.id, ensurePdfExtension(e.target.value));
                          setEditingId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            updateDisplayName(
                              staged.id,
                              ensurePdfExtension((e.target as HTMLInputElement).value)
                            );
                            setEditingId(null);
                          }
                          if (e.key === "Escape") setEditingId(null);
                        }}
                      />
                    ) : (
                      <>
                        <p className="truncate text-sm font-medium">{fullName}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatBytes(staged.file.size)}
                        </p>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    disabled={disabled}
                    aria-label={`Rename ${fullName}`}
                    onClick={() => setEditingId(staged.id)}
                  >
                    <PencilIcon className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8 text-destructive hover:text-destructive"
                    disabled={disabled}
                    aria-label={`Remove ${fullName}`}
                    onClick={() => removeFile(staged.id)}
                  >
                    <Trash2Icon className="size-4" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      <div
        role="presentation"
        onClick={() => {
          if (!disabled) inputRef.current?.click();
        }}
        onDragEnter={(ev) => {
          ev.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragOver={(ev) => {
          ev.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragLeave={(ev) => {
          ev.preventDefault();
          if (!ev.currentTarget.contains(ev.relatedTarget as Node)) {
            setIsDragging(false);
          }
        }}
        onDrop={(ev) => {
          ev.preventDefault();
          setIsDragging(false);
          if (disabled) return;
          const dropped = ev.dataTransfer.files;
          if (dropped?.length) addFiles(dropped);
        }}
        className={cn(
          "flex min-h-[9rem] cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors",
          disabled && "pointer-events-none opacity-60",
          isDragging
            ? "border-primary bg-primary/10 text-foreground"
            : "border-border/80 bg-muted/20 text-muted-foreground hover:border-foreground/25 hover:bg-muted/35"
        )}
      >
        <UploadIcon
          className={cn("size-9 shrink-0", isDragging ? "text-primary" : "text-muted-foreground/80")}
          strokeWidth={1.25}
          aria-hidden
        />
        <div className="space-y-0.5 text-xs leading-snug">
          <p className="font-medium text-foreground/90">
            {isDragging ? "Drop PDFs here" : "Drop PDF drawings here"}
          </p>
          <p className="text-muted-foreground">
            or click to browse · PDF only · up to {maxMb}MB each
          </p>
        </div>
      </div>

      {error ? (
        <ErrorState variant="inline" title="Upload failed" description={error} actions={[]} />
      ) : null}
    </section>
  );
}

/** Build a File for upload using the user-edited display name. */
export function fileForUpload(staged: StagedDrawingPdf): File {
  const name = /\.pdf$/i.test(staged.displayName.trim())
    ? staged.displayName.trim()
    : `${staged.displayName.trim()}.pdf`;
  return new File([staged.file], name || "drawing.pdf", {
    type: staged.file.type || "application/pdf",
  });
}
