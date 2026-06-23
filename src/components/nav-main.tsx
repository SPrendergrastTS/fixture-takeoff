"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"

import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import {
  navigateWorkbench,
  useWorkbenchSearchParams,
} from "@/lib/fixture-intake/workbench-navigation"

export function NavMain({
  items,
}: {
  items: {
    title: string
    url: string
    icon?: React.ReactNode
  }[]
}) {
  const pathname = usePathname()
  const searchParams = useWorkbenchSearchParams()
  const selectedDocumentId = searchParams.get("documentId")

  return (
    <SidebarGroup>
      <SidebarGroupContent className="flex flex-col gap-2">
        <SidebarMenu>
          {items.map((item) => {
            const isRootWorkbench = item.url === "/"
            return (
              <SidebarMenuItem key={item.title}>
                {isRootWorkbench ? (
                  <SidebarMenuButton
                    type="button"
                    tooltip={item.title}
                    isActive={pathname === item.url && !selectedDocumentId}
                    onClick={() =>
                      navigateWorkbench({
                        documentId: null,
                        view: null,
                        mode: "push",
                      })
                    }
                  >
                    {item.icon}
                    <span>{item.title}</span>
                  </SidebarMenuButton>
                ) : (
                  <SidebarMenuButton
                    tooltip={item.title}
                    isActive={pathname === item.url}
                    render={<Link href={item.url} />}
                  >
                    {item.icon}
                    <span>{item.title}</span>
                  </SidebarMenuButton>
                )}
              </SidebarMenuItem>
            )
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
