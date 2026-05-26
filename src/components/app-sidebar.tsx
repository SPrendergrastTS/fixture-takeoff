"use client"

import * as React from "react"
import Link from "next/link"

import { NavMain } from "@/components/nav-main"
import { NavUploads } from "@/components/nav-uploads"
import { IntakeUploadDialogHost } from "@/components/fixture-intake/intake-upload-dialog-host"
import { NavUser } from "@/components/nav-user"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { DatabaseZapIcon, RocketIcon, SettingsIcon } from "lucide-react"

const data = {
  navMain: [
    {
      title: "Intake MVP",
      url: "/intake",
      icon: <DatabaseZapIcon />,
    },
    {
      title: "Settings",
      url: "/settings",
      icon: <SettingsIcon />,
    },
  ],
}

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  return (
    <>
      <Sidebar collapsible="offcanvas" {...props}>
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                className="h-auto min-h-8 data-[slot=sidebar-menu-button]:p-1.5!"
                render={<Link href="/" />}
              >
                <RocketIcon className="size-5!" />
                <span className="text-xl font-medium leading-7 tracking-tight">TakeoffApp</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <NavMain items={data.navMain} />
          <NavUploads />
        </SidebarContent>
        <SidebarFooter>
          <NavUser />
        </SidebarFooter>
      </Sidebar>
      <IntakeUploadDialogHost />
    </>
  )
}
