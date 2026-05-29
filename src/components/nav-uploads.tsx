"use client"

import * as React from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"

import { IntakeDocumentStatusIndicator } from "@/components/fixture-intake/intake-document-status-indicator"
import { IntakeDocumentActionsMenu } from "@/components/fixture-intake/intake-document-actions-menu"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import type { ExtractionResult, IntakeDocument } from "@/lib/fixture-intake/types"
import {
  subscribeIntakeAgentActivity,
  subscribeIntakeDocumentsChanged,
  isIntakeAgentRunning,
} from "@/lib/fixture-intake/events"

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
      <SidebarGroupLabel>Projects</SidebarGroupLabel>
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
                <IntakeDocumentStatusIndicator
                  document={upload.document}
                  fixtureCount={upload.fixtureCount}
                  isAgentRunning={isIntakeAgentRunning(upload.document.id)}
                  className="text-sidebar-foreground/70"
                />
                <span className="min-w-0 truncate">
                  {upload.document.projectName || upload.document.filename}
                </span>
              </SidebarMenuButton>
              <IntakeDocumentActionsMenu
                documentId={upload.document.id}
                filename={upload.document.filename}
                projectName={upload.document.projectName}
                variant="sidebar"
              />
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
        ) : null}
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
