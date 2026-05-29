"use client";

import * as React from "react";
import Link from "next/link";
import { Loader2Icon, UploadIcon } from "lucide-react";

import { IntakeDocumentStatusIndicator } from "@/components/fixture-intake/intake-document-status-indicator";
import { submitIntakeUpload, isIntakeAgentRunning } from "@/lib/fixture-intake/events";
import type { IntakeDocument } from "@/lib/fixture-intake/types";
import { cn } from "@/lib/utils";

const ACCEPT =
  ".pdf,.xlsx,.xls,.xlsm,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function isIntakeFile(file: File): boolean {
  if (/\.(pdf|xlsx|xls|xlsm)$/i.test(file.name)) return true;
  return (
    file.type === "application/pdf" ||
    file.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    file.type === "application/vnd.ms-excel"
  );
}

type RecentProject = {
  document: IntakeDocument;
  title: string;
  fixtureCount: number;
};

export function FixtureIntakeEmptyState({
  busy = false,
  recentProjects = [],
}: {
  busy?: boolean;
  recentProjects?: RecentProject[];
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  function uploadFiles(incoming: FileList | File[]) {
    setError(null);
    const files = Array.from(incoming).filter(isIntakeFile);
    if (files.length === 0) {
      setError("Add a PDF or Excel fixture schedule.");
      return;
    }
    submitIntakeUpload({ files });
  }

  return (
    <div className="flex min-h-[min(720px,calc(100dvh-12rem))] flex-1 flex-col items-center justify-center px-4 py-10">
      <div className="flex w-full max-w-2xl flex-col items-center gap-8 text-center">
        <div className="space-y-3">
          <h1 className="text-4xl font-semibold tracking-tight text-foreground md:text-5xl">
            Upload a fixture schedule
          </h1>
          <p className="mx-auto max-w-lg text-base text-muted-foreground md:text-lg">
            Drop a PDF or Excel lighting schedule to extract fixture data, then find manufacturer
            spec sheets and model numbers.
          </p>
        </div>

        <div className="w-full space-y-3">
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT}
            multiple
            disabled={busy}
            className="sr-only"
            onChange={(event) => {
              if (event.target.files?.length) uploadFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <div
            role="button"
            tabIndex={busy ? -1 : 0}
            onKeyDown={(event) => {
              if (busy) return;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                inputRef.current?.click();
              }
            }}
            onClick={() => !busy && inputRef.current?.click()}
            onDragEnter={(event) => {
              event.preventDefault();
              if (!busy) setIsDragging(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              if (!busy) setIsDragging(true);
            }}
            onDragLeave={(event) => {
              event.preventDefault();
              setIsDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setIsDragging(false);
              if (busy) return;
              if (event.dataTransfer.files.length) uploadFiles(event.dataTransfer.files);
            }}
            className={cn(
              "flex min-h-[220px] cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors md:min-h-[260px] md:py-16",
              isDragging
                ? "border-primary bg-primary/5"
                : "border-border/80 bg-muted/15 hover:bg-muted/30",
              busy && "pointer-events-none opacity-60"
            )}
          >
            {busy ? (
              <Loader2Icon className="size-10 animate-spin text-muted-foreground" />
            ) : (
              <div className="flex size-14 items-center justify-center rounded-full bg-muted/60">
                <UploadIcon className="size-7 text-muted-foreground" />
              </div>
            )}
            <div className="space-y-1">
              <p className="text-lg font-medium text-foreground">
                {busy ? "Uploading schedule…" : "Drop files here or click to browse"}
              </p>
              <p className="text-sm text-muted-foreground">PDF, XLSX, XLS, XLSM</p>
            </div>
          </div>

          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>

        {recentProjects.length > 0 ? (
          <div className="w-full space-y-3 text-center">
            <h2 className="text-sm font-semibold text-foreground">Recent projects</h2>
            <ul className="flex flex-col items-center gap-2">
              {recentProjects.map((project) => (
                <li key={project.document.id}>
                  <Link
                    href={`/intake?documentId=${encodeURIComponent(project.document.id)}`}
                    className="inline-flex items-center gap-2 px-2 py-1.5 text-sm transition-colors hover:text-foreground/80"
                  >
                    <IntakeDocumentStatusIndicator
                      document={project.document}
                      fixtureCount={project.fixtureCount}
                      isAgentRunning={isIntakeAgentRunning(project.document.id)}
                    />
                    <span className="font-medium text-foreground">{project.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}
