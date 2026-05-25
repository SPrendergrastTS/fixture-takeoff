"use client"

import * as React from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"

import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import type { ExtractionResult, IntakeDocument } from "@/lib/fixture-intake/types"
import { cn } from "@/lib/utils"

type UploadItem = {
  document: IntakeDocument
  fixtureCount: number
}

export function NavUploads() {
  const searchParams = useSearchParams()
  const selectedDocumentId = searchParams.get("documentId")
  const [uploads, setUploads] = React.useState<UploadItem[]>([])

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

    return () => {
      cancelled = true
    }
  }, [])

  if (uploads.length === 0) return null

  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden">
      <SidebarGroupLabel>Uploads</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {uploads.map((upload) => (
            <SidebarMenuItem key={upload.document.id}>
              <SidebarMenuButton
                size="sm"
                tooltip={upload.document.filename}
                isActive={selectedDocumentId === upload.document.id}
                render={<Link href={`/intake?documentId=${encodeURIComponent(upload.document.id)}`} />}
              >
                <StatusDot document={upload.document} fixtureCount={upload.fixtureCount} />
                <span>{upload.document.filename}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

function StatusDot({
  document,
  fixtureCount,
}: {
  document: IntakeDocument
  fixtureCount: number
}) {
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
