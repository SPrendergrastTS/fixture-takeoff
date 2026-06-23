"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { MoreHorizontalIcon } from "lucide-react";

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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidebarMenuAction, useSidebar } from "@/components/ui/sidebar";
import {
  notifyIntakeDocumentRenamed,
  notifyIntakeDocumentsChanged,
} from "@/lib/fixture-intake/events";
import { patchCachedIntakeDocument } from "@/lib/fixture-intake/document-history-client";
import {
  navigateWorkbench,
  useWorkbenchSearchParams,
} from "@/lib/fixture-intake/workbench-navigation";
import type { IntakeDocument } from "@/lib/fixture-intake/types";

export function IntakeDocumentActionsMenu({
  documentId,
  filename,
  projectName,
  variant = "sidebar",
  className,
}: {
  documentId: string;
  filename: string;
  projectName?: string | null;
  variant?: "sidebar" | "inline";
  className?: string;
}) {
  const { isMobile } = useSidebar();
  const nextSearchParams = useSearchParams();
  const searchParams = useWorkbenchSearchParams(nextSearchParams.toString());
  const selectedDocumentId = searchParams.get("documentId");
  const [renameOpen, setRenameOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [nextProjectName, setNextProjectName] = React.useState(projectName ?? "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function handleRename() {
    const trimmed = nextProjectName.trim();
    if (!trimmed) {
      setError("Enter a project name.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/fixture-intake/documents/${encodeURIComponent(documentId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectName: trimmed }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error ?? "Rename failed.");
      }
      const document = parseRenameResponse(await response.json());
      patchCachedIntakeDocument(document);
      notifyIntakeDocumentRenamed(document);
      setRenameOpen(false);
    } catch (renameError) {
      setError(renameError instanceof Error ? renameError.message : "Rename failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/fixture-intake/documents/${encodeURIComponent(documentId)}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error ?? "Delete failed.");
      }
      setDeleteOpen(false);
      notifyIntakeDocumentsChanged();
      if (selectedDocumentId === documentId) {
        navigateWorkbench({ documentId: null, view: null, mode: "replace" });
      }
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Delete failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          className={className}
          render={
            variant === "sidebar" ? (
              <SidebarMenuAction showOnHover className="aria-expanded:bg-muted" />
            ) : (
              <Button
                variant="ghost"
                size="icon-sm"
                className="shrink-0"
                aria-label="Document actions"
              />
            )
          }
        >
          <MoreHorizontalIcon />
          <span className="sr-only">Document actions</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="w-40"
          side={variant === "sidebar" ? (isMobile ? "bottom" : "right") : "bottom"}
          align={variant === "sidebar" ? (isMobile ? "end" : "start") : "end"}
        >
          <DropdownMenuItem
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setDeleteOpen(false);
              setNextProjectName(projectName ?? "");
              setError(null);
              setRenameOpen(true);
            }}
          >
            Rename project
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setRenameOpen(false);
              setDeleteOpen(true);
            }}
          >
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>Rename project</DialogTitle>
            <DialogDescription>
              Update the project title shown in the workbench and uploads list.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="intake-rename-project">Project name</Label>
            <Input
              id="intake-rename-project"
              value={nextProjectName}
              onChange={(event) => setNextProjectName(event.target.value)}
              autoFocus
              disabled={busy}
              onKeyDown={(event) => {
                if (event.key === "Enter") void handleRename();
              }}
            />
          </div>
          {error ? (
            <ErrorState variant="inline" title="Rename failed" description={error} actions={[]} />
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setRenameOpen(false)}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => void handleRename()}>
              {busy ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>Delete upload</DialogTitle>
            <DialogDescription>
              Remove <span className="font-medium text-foreground">{filename}</span> and its extracted
              fixtures from this session?
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <ErrorState variant="inline" title="Delete failed" description={error} actions={[]} />
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void handleDelete()}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function parseRenameResponse(payload: unknown): IntakeDocument {
  if (isIntakeDocument(payload)) return payload;
  if (
    payload &&
    typeof payload === "object" &&
    "document" in payload &&
    isIntakeDocument((payload as { document?: unknown }).document)
  ) {
    return (payload as { document: IntakeDocument }).document;
  }
  throw new Error("Rename response did not include the project.");
}

function isIntakeDocument(value: unknown): value is IntakeDocument {
  return Boolean(
    value &&
      typeof value === "object" &&
      typeof (value as { id?: unknown }).id === "string" &&
      typeof (value as { filename?: unknown }).filename === "string"
  );
}
