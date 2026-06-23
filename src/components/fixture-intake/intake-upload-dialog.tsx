"use client";

import * as React from "react";
import { FileTextIcon, Trash2Icon, UploadIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

const ACCEPT =
  ".pdf,.csv,.tsv,.txt,.md,.json,.docx,.xlsx,.xlsm,.zip,application/pdf,text/plain,text/csv,text/tab-separated-values,application/json,application/zip,application/x-zip-compressed,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

type StagedFile = {
  id: string;
  file: File;
};

function newId(): string {
  return `intake_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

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

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export type IntakeUploadDialogSubmit = {
  projectName?: string;
  files: File[];
};

export function IntakeUploadDialog({
  open,
  onOpenChange,
  onSubmit,
  busy = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (payload: IntakeUploadDialogSubmit) => void;
  busy?: boolean;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [projectName, setProjectName] = React.useState("");
  const [staged, setStaged] = React.useState<StagedFile[]>([]);
  const [isDragging, setIsDragging] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) {
      setProjectName("");
      setStaged([]);
      setError(null);
      setIsDragging(false);
    }
  }, [open]);

  function addFiles(incoming: FileList | File[]) {
    setError(null);
    const next = [...staged];
    for (const file of Array.from(incoming)) {
      if (!isIntakeFile(file)) {
        setError(`"${file.name}" is not a supported project file.`);
        continue;
      }
      next.push({ id: newId(), file });
    }
    setStaged(next);
  }

  function handleSubmit() {
    if (staged.length === 0) {
      setError("Add at least one file to upload.");
      return;
    }
    onSubmit({
      projectName: projectName.trim() || undefined,
      files: staged.map((item) => item.file),
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent showCloseButton={!busy} className="gap-4 overflow-x-hidden sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Upload project files</DialogTitle>
          <DialogDescription>
            Optionally name this project, then add one or many files. The agent will find the
            lighting schedule and extract fixture context from everything readable.
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-4 overflow-hidden">
          <div className="space-y-2">
            <Label htmlFor="intake-project-name">Project name (optional)</Label>
            <Input
              id="intake-project-name"
              value={projectName}
              onChange={(event) => setProjectName(event.target.value)}
              placeholder="e.g. Tower A – Level 2"
              disabled={busy}
              autoFocus
            />
          </div>

          <div className="min-w-0 space-y-2 overflow-hidden">
            <Label>Files</Label>
            <input
              ref={inputRef}
              type="file"
              accept={ACCEPT}
              multiple
              disabled={busy}
              className="sr-only"
              onChange={(event) => {
                if (event.target.files?.length) addFiles(event.target.files);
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
                if (event.dataTransfer.files.length) addFiles(event.dataTransfer.files);
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center transition-colors",
                isDragging
                  ? "border-primary bg-primary/5"
                  : "border-border/70 bg-muted/20 hover:bg-muted/35",
                busy && "pointer-events-none opacity-60"
              )}
            >
              <UploadIcon className="size-5 text-muted-foreground" />
              <p className="text-sm font-medium">Drop files here or click to browse</p>
              <p className="text-xs text-muted-foreground">PDF, Office, CSV, text, JSON, ZIP</p>
            </div>

            {staged.length > 0 ? (
              <ul className="max-h-40 min-w-0 space-y-2 overflow-x-hidden overflow-y-auto rounded-md border p-2">
                {staged.map((item) => (
                  <li
                    key={item.id}
                    className="flex min-w-0 items-center gap-2 rounded-md bg-muted/30 px-2 py-1.5 text-sm"
                  >
                    <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1 overflow-hidden">
                      <p className="truncate font-medium" title={item.file.name}>
                        {item.file.name}
                      </p>
                      <p className="text-xs text-muted-foreground">{formatBytes(item.file.size)}</p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 shrink-0 p-0 text-muted-foreground hover:text-destructive"
                      disabled={busy}
                      onClick={() => setStaged((current) => current.filter((f) => f.id !== item.id))}
                      aria-label={`Remove ${item.file.name}`}
                    >
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}

            {error ? (
              <ErrorState variant="inline" title="Upload failed" description={error} actions={[]} />
            ) : null}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy || staged.length === 0} onClick={handleSubmit}>
            {busy ? "Uploading…" : `Upload${staged.length ? ` (${staged.length})` : ""}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
