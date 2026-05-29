"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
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
import { notifyIntakeDocumentsChanged } from "@/lib/fixture-intake/events";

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
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const selectedDocumentId = searchParams.get("documentId");
  const [renameOpen, setRenameOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [nextProjectName, setNextProjectName] = React.useState(projectName ?? "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (renameOpen) {
      setNextProjectName(projectName ?? "");
      setError(null);
    }
  }, [renameOpen, projectName]);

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
      setRenameOpen(false);
      notifyIntakeDocumentsChanged();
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
        const params = new URLSearchParams(searchParams.toString());
        params.delete("documentId");
        const next = params.toString();
        router.replace(next ? `${pathname}?${next}` : pathname);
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
              Save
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
