"use client"

import * as React from "react"

import { NavMain } from "@/components/nav-main"
import { NavUploads, NavUploadsFallback } from "@/components/nav-uploads"
import { IntakeUploadDialogHost } from "@/components/fixture-intake/intake-upload-dialog-host"
import { NavUser } from "@/components/nav-user"
import { navigateWorkbench } from "@/lib/fixture-intake/workbench-navigation"
import type { IntakeDocumentSummary } from "@/lib/fixture-intake/types"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { RocketIcon, SettingsIcon, SquarePlusIcon } from "lucide-react"

const data = {
  navMain: [
    {
      title: "New Project",
      url: "/",
      icon: <SquarePlusIcon />,
    },
    {
      title: "Settings",
      url: "/settings",
      icon: <SettingsIcon />,
    },
  ],
}

export function AppSidebar({
  initialUploads,
  ...props
}: React.ComponentProps<typeof Sidebar> & {
  initialUploads: IntakeDocumentSummary[]
}) {
  return (
    <>
      <Sidebar collapsible="offcanvas" {...props}>
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                type="button"
                onClick={() =>
                  navigateWorkbench({
                    documentId: null,
                    view: null,
                    mode: "push",
                  })
                }
              >
                <RocketIcon />
                <span className="truncate font-medium">Takeoff</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <NavMain items={data.navMain} />
          <React.Suspense fallback={<NavUploadsFallback initialUploads={initialUploads} />}>
            <NavUploads initialUploads={initialUploads} />
          </React.Suspense>
        </SidebarContent>
        <SidebarFooter>
          <NavUser />
        </SidebarFooter>
      </Sidebar>
      <IntakeUploadDialogHost />
    </>
  )
}
