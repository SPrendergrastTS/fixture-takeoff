"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { MoreHorizontalIcon, PlusIcon, Loader2Icon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { ErrorState } from "@/components/ui/error-state"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import type { ExtractionResult, IntakeDocument } from "@/lib/fixture-intake/types"
import {
  notifyIntakeDocumentsChanged,
  notifyIntakeAgentStarted,
  notifyIntakeAgentStopped,
  openIntakeUploadDialog,
  subscribeIntakeAgentActivity,
  subscribeIntakeDocumentsChanged,
  isIntakeAgentRunning,
} from "@/lib/fixture-intake/events"
import { cn } from "@/lib/utils"

type UploadItem = {
  document: IntakeDocument
  fixtureCount: number
}

export function NavUploads() {
  const searchParams = useSearchParams()
  const selectedDocumentId = searchParams.get("documentId")
  const [uploads, setUploads] = React.useState<UploadItem[]>([])
  const [, setAgentActivityVersion] = React.useState(0)

  React.useEffect(() => {
    return subscribeIntakeAgentActivity(() => {
      setAgentActivityVersion((version) => version + 1)
    })
  }, [])

  React.useEffect(() => {
    let cancelled = false

    async function loadUploads() {
      try {
        const response = await fetch("/api/fixture-intake/documents", { cache: "no-store" })
        const history = (await response.json()) as ExtractionResult[]
        if (!cancelled && response.ok) {
          setUploads(
            history.map((item) => ({
              document: item.document,
              fixtureCount: item.fixtures.length,
            }))
          )
        }
      } catch {
        if (!cancelled) setUploads([])
      }
    }

    void loadUploads()
    const unsubscribe = subscribeIntakeDocumentsChanged(() => {
      void loadUploads()
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden">
      <SidebarGroupLabel className="justify-between pr-0.5">
        Uploads
        <button
          type="button"
          onClick={openIntakeUploadDialog}
          aria-label="Upload document"
          className="flex size-5 shrink-0 items-center justify-center rounded-sm text-sidebar-foreground/70 outline-hidden transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-sidebar-ring"
        >
          <PlusIcon className="size-3.5" />
        </button>
      </SidebarGroupLabel>
      <SidebarGroupContent>
        {uploads.length > 0 ? (
        <SidebarMenu>
          {uploads.map((upload) => (
            <SidebarMenuItem key={upload.document.id}>
              <SidebarMenuButton
                size="sm"
                tooltip={
                  upload.document.projectName
                    ? `${upload.document.projectName} · ${upload.document.filename}`
                    : upload.document.filename
                }
                isActive={selectedDocumentId === upload.document.id}
                render={<Link href={`/intake?documentId=${encodeURIComponent(upload.document.id)}`} />}
              >
                <StatusIndicator
                  document={upload.document}
                  fixtureCount={upload.fixtureCount}
                  isAgentRunning={isIntakeAgentRunning(upload.document.id)}
                />
                <span className="min-w-0 truncate">
                  {upload.document.projectName || upload.document.filename}
                </span>
              </SidebarMenuButton>
              <UploadItemActions
                documentId={upload.document.id}
                filename={upload.document.filename}
              />
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
        ) : null}
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

function UploadItemActions({
  documentId,
  filename,
}: {
  documentId: string
  filename: string
}) {
  const { isMobile } = useSidebar()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const selectedDocumentId = searchParams.get("documentId")
  const [renameOpen, setRenameOpen] = React.useState(false)
  const [deleteOpen, setDeleteOpen] = React.useState(false)
  const [nextName, setNextName] = React.useState(filename)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (renameOpen) {
      setNextName(filename)
      setError(null)
    }
  }, [renameOpen, filename])

  async function handleRename() {
    const trimmed = nextName.trim()
    if (!trimmed) {
      setError("Enter a filename.")
      return
    }

    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/fixture-intake/documents/${encodeURIComponent(documentId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: trimmed }),
      })
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null
        throw new Error(payload?.error ?? "Rename failed.")
      }
      setRenameOpen(false)
      notifyIntakeDocumentsChanged()
    } catch (renameError) {
      setError(renameError instanceof Error ? renameError.message : "Rename failed.")
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete() {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/fixture-intake/documents/${encodeURIComponent(documentId)}`, {
        method: "DELETE",
      })
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null
        throw new Error(payload?.error ?? "Delete failed.")
      }
      setDeleteOpen(false)
      notifyIntakeDocumentsChanged()
      if (selectedDocumentId === documentId) {
        const params = new URLSearchParams(searchParams.toString())
        params.delete("documentId")
        const next = params.toString()
        router.replace(next ? `${pathname}?${next}` : pathname)
      }
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Delete failed.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <SidebarMenuAction showOnHover className="aria-expanded:bg-muted" />
          }
        >
          <MoreHorizontalIcon />
          <span className="sr-only">Upload actions</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="w-36"
          side={isMobile ? "bottom" : "right"}
          align={isMobile ? "end" : "start"}
        >
          <DropdownMenuItem
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              setDeleteOpen(false)
              setRenameOpen(true)
            }}
          >
            Rename
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              setRenameOpen(false)
              setDeleteOpen(true)
            }}
          >
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>Rename upload</DialogTitle>
            <DialogDescription>Update the display name for this document.</DialogDescription>
          </DialogHeader>
          <Input
            value={nextName}
            onChange={(event) => setNextName(event.target.value)}
            autoFocus
            disabled={busy}
            onKeyDown={(event) => {
              if (event.key === "Enter") void handleRename()
            }}
          />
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
  )
}

function StatusIndicator({
  document,
  fixtureCount,
  isAgentRunning,
}: {
  document: IntakeDocument
  fixtureCount: number
  isAgentRunning: boolean
}) {
  if (isAgentRunning) {
    return (
      <span
        className="flex size-2 shrink-0 items-center justify-center"
        aria-label="Agent running"
        title="Agent running"
      >
        <Loader2Icon className="!size-2 animate-spin text-sidebar-foreground/70" />
      </span>
    )
  }

  const status =
    document.status === "extracted" && fixtureCount > 0
      ? "complete"
      : document.status === "failed"
        ? "failed"
        : document.status === "extracted"
          ? "empty"
          : "processing"
  const color =
    status === "complete"
      ? "bg-emerald-600"
      : status === "failed"
        ? "bg-destructive"
        : status === "empty"
          ? "bg-muted-foreground"
          : "bg-amber-500"

  return (
    <span
      aria-label={status}
      title={status}
      className={cn("size-2 shrink-0 rounded-full", color)}
    />
  )
}
