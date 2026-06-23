"use client"

import * as React from "react"
import { useSearchParams } from "next/navigation"

import { IntakeDocumentActionsMenu } from "@/components/fixture-intake/intake-document-actions-menu"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
} from "@/components/ui/sidebar"
import type { IntakeDocument, IntakeDocumentSummary } from "@/lib/fixture-intake/types"
import {
  subscribeIntakeDocumentRenamed,
  subscribeIntakeDocumentsChanged,
} from "@/lib/fixture-intake/events"
import { loadIntakeDocumentSummaries } from "@/lib/fixture-intake/document-history-client"
import {
  navigateWorkbench,
  useWorkbenchSearchParams,
} from "@/lib/fixture-intake/workbench-navigation"

type UploadItem = {
  document: IntakeDocument
  fixtureCount: number
}

let cachedUploadItems: UploadItem[] | null = null

export function NavUploads({
  initialUploads,
}: {
  initialUploads?: IntakeDocumentSummary[]
}) {
  const nextSearchParams = useSearchParams()
  const searchParams = useWorkbenchSearchParams(nextSearchParams.toString())
  const selectedDocumentId = searchParams.get("documentId")
  const [uploads, setUploads] = React.useState<UploadItem[]>(() =>
    initialUploadItems(initialUploads)
  )
  const [isLoading, setIsLoading] = React.useState(
    !initialUploads && !cachedUploadItems
  )
  const hasInitialUploadsRef = React.useRef(Boolean(initialUploads || cachedUploadItems))
  const uploadsLengthRef = React.useRef(uploads.length)

  React.useEffect(() => {
    uploadsLengthRef.current = uploads.length
  }, [uploads.length])

  React.useEffect(() => {
    let cancelled = false
    let loadSeq = 0

    async function loadUploads(force = false) {
      const seq = ++loadSeq
      setIsLoading((current) => (uploadsLengthRef.current === 0 ? true : current))
      try {
        const history = await loadIntakeDocumentSummaries({ force })
        if (!cancelled && seq === loadSeq) {
          const nextUploads = uploadItemsFromSummaries(history)
          cachedUploadItems = nextUploads
          uploadsLengthRef.current = nextUploads.length
          setUploads(nextUploads)
        }
      } catch {
        if (!cancelled && seq === loadSeq && uploadsLengthRef.current === 0) setUploads([])
      } finally {
        if (!cancelled && seq === loadSeq) {
          setIsLoading(false)
        }
      }
    }

    if (!hasInitialUploadsRef.current) void loadUploads()
    const unsubscribe = subscribeIntakeDocumentsChanged(() => {
      void loadUploads(true)
    })
    const unsubscribeRename = subscribeIntakeDocumentRenamed((document) => {
      setUploads((current) => {
        const nextUploads = current.map((upload) =>
          upload.document.id === document.id
            ? { ...upload, document: { ...upload.document, ...document } }
            : upload
        )
        cachedUploadItems = nextUploads
        uploadsLengthRef.current = nextUploads.length
        return nextUploads
      })
    })

    return () => {
      cancelled = true
      unsubscribe()
      unsubscribeRename()
    }
  }, [])

  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden">
      <SidebarGroupLabel>Projects</SidebarGroupLabel>
      <SidebarGroupContent>
        {isLoading ? (
          <NavUploadsSkeletonRows />
        ) : uploads.length > 0 ? (
          <NavUploadsList uploads={uploads} selectedDocumentId={selectedDocumentId} />
        ) : null}
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

function initialUploadItems(initialUploads: IntakeDocumentSummary[] | undefined): UploadItem[] {
  if (initialUploads) {
    const items = uploadItemsFromSummaries(initialUploads)
    cachedUploadItems = items
    return items
  }
  return cachedUploadItems ?? []
}

function uploadItemsFromSummaries(summaries: IntakeDocumentSummary[]): UploadItem[] {
  return summaries.map((item) => ({
    document: item.document,
    fixtureCount: item.fixtureCount,
  }))
}

export function NavUploadsFallback({
  initialUploads,
}: {
  initialUploads?: IntakeDocumentSummary[]
}) {
  const uploads = cachedUploadItems ?? uploadItemsFromSummaries(initialUploads ?? [])
  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden">
      <SidebarGroupLabel>Projects</SidebarGroupLabel>
      <SidebarGroupContent>
        {uploads.length > 0 ? (
          <NavUploadsList uploads={uploads} selectedDocumentId={null} showActions={false} />
        ) : (
          <NavUploadsSkeletonRows />
        )}
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

export function NavUploadsSkeleton() {
  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden">
      <SidebarGroupLabel>Projects</SidebarGroupLabel>
      <SidebarGroupContent>
        <NavUploadsSkeletonRows />
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

function NavUploadsList({
  uploads,
  selectedDocumentId,
  showActions = true,
}: {
  uploads: UploadItem[]
  selectedDocumentId: string | null
  showActions?: boolean
}) {
  return (
    <SidebarMenu>
      {uploads.map((upload) => (
        <SidebarMenuItem key={upload.document.id}>
          <SidebarMenuButton
            type="button"
            size="sm"
            tooltip={
              upload.document.projectName
                ? `${upload.document.projectName} - ${upload.document.filename}`
                : upload.document.filename
            }
            isActive={selectedDocumentId === upload.document.id}
            onClick={() =>
              navigateWorkbench({
                documentId: upload.document.id,
                view: null,
                mode: "push",
              })
            }
          >
            <span className="min-w-0 truncate">
              {upload.document.projectName || upload.document.filename}
            </span>
          </SidebarMenuButton>
          {showActions ? (
            <IntakeDocumentActionsMenu
              documentId={upload.document.id}
              filename={upload.document.filename}
              projectName={upload.document.projectName}
              variant="sidebar"
            />
          ) : null}
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  )
}

function NavUploadsSkeletonRows() {
  return (
    <SidebarMenu aria-label="Loading projects">
      <SidebarMenuItem>
        <SidebarMenuSkeleton width="66%" />
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuSkeleton width="78%" />
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuSkeleton width="58%" />
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
