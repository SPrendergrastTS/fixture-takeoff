"use client";

import * as React from "react";
import { Loader2Icon, UploadIcon } from "lucide-react";

import { submitIntakeUpload } from "@/lib/fixture-intake/events";
import { cn } from "@/lib/utils";

const ACCEPT =
  ".pdf,.csv,.tsv,.txt,.md,.json,.docx,.xlsx,.xlsm,.zip,application/pdf,text/plain,text/csv,text/tab-separated-values,application/json,application/zip,application/x-zip-compressed,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function isIntakeFile(file: File): boolean {
  if (/\.(pdf|csv|tsv|txt|md|json|docx|xlsx|xlsm|zip)$/i.test(file.name)) return true;
  return (
    file.type === "application/pdf" ||
    file.type === "text/plain" ||
    file.type === "text/csv" ||
    file.type === "text/tab-separated-values" ||
    file.type === "application/json" ||
    file.type === "application/zip" ||
    file.type === "application/x-zip-compressed" ||
    file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    file.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
}

export function FixtureIntakeEmptyState({
  busy = false,
  disabled = false,
  disabledMessage,
}: {
  busy?: boolean;
  disabled?: boolean;
  disabledMessage?: string | null;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [isSubmittingUpload, setIsSubmittingUpload] = React.useState(false);
  const isBusy = busy || isSubmittingUpload;
  const isDisabled = isBusy || disabled;

  function uploadFiles(incoming: FileList | File[]) {
    if (isDisabled) {
      if (disabledMessage) setError(disabledMessage);
      return;
    }
    setError(null);
    const files = Array.from(incoming).filter(isIntakeFile);
    if (files.length === 0) {
      setError("Add one or more project files.");
      return;
    }
    setIsSubmittingUpload(true);
    submitIntakeUpload({ files });
  }

  return (
    <div className="flex min-h-[min(720px,calc(100dvh-12rem))] flex-1 flex-col items-center justify-center px-4 py-10">
      <div className="flex w-full max-w-2xl flex-col items-center gap-8 text-center">
        <div className="space-y-3">
          <h1 className="text-4xl font-semibold tracking-tight text-foreground md:text-5xl">
            Upload project files
          </h1>
          <p className="mx-auto max-w-lg text-base text-muted-foreground md:text-lg">
            Drop one or many PDFs, specs, drawings, notes, or ZIPs. The agent will find the
            lighting schedule and extract fixture context from everything readable.
          </p>
        </div>

        <div className="w-full space-y-3">
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT}
            multiple
            disabled={isDisabled}
            className="sr-only"
            onChange={(event) => {
              if (event.target.files?.length) uploadFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <div
            role="button"
            tabIndex={isDisabled ? -1 : 0}
            onKeyDown={(event) => {
              if (isDisabled) return;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                inputRef.current?.click();
              }
            }}
            onClick={() => !isDisabled && inputRef.current?.click()}
            onDragEnter={(event) => {
              event.preventDefault();
              if (!isDisabled) setIsDragging(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              if (!isDisabled) setIsDragging(true);
            }}
            onDragLeave={(event) => {
              event.preventDefault();
              setIsDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setIsDragging(false);
              if (isDisabled) {
                if (disabledMessage) setError(disabledMessage);
                return;
              }
              if (event.dataTransfer.files.length) uploadFiles(event.dataTransfer.files);
            }}
            className={cn(
              "flex min-h-[220px] cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors md:min-h-[260px] md:py-16",
              isDragging
                ? "border-primary bg-primary/5"
                : "border-border/80 bg-muted/15 hover:bg-muted/30",
              isDisabled && "pointer-events-none opacity-60"
            )}
          >
            {isBusy ? (
              <Loader2Icon className="size-10 animate-spin text-muted-foreground" />
            ) : disabled ? (
              <UploadIcon className="size-10 text-muted-foreground" />
            ) : (
              <div className="flex size-14 items-center justify-center rounded-full bg-muted/60">
                <UploadIcon className="size-7 text-muted-foreground" />
              </div>
            )}
            <div className="space-y-1">
              <p className="text-lg font-medium text-foreground">
                {isBusy
                  ? "Uploading project files..."
                  : disabled
                    ? disabledMessage?.startsWith("Checking")
                      ? disabledMessage
                      : "OpenAI key unavailable"
                    : "Drop files here or click to browse"}
              </p>
              <p className="text-sm text-muted-foreground">PDF, Office, CSV, text, JSON, ZIP</p>
            </div>
          </div>

          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          {!error && disabled && disabledMessage ? (
            <p className="text-sm text-destructive">{disabledMessage}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
