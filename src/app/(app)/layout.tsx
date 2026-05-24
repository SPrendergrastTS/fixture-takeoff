import { TakeoffAppShell } from "@/components/takeoff-app-shell"

export default function AppLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return <TakeoffAppShell>{children}</TakeoffAppShell>
}
