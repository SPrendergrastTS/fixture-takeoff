import { TakeoffAppShell } from "@/components/takeoff-app-shell"
import { loadIntakeShellSummaries } from "@/lib/fixture-intake/intake-server-data"

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const initialUploads = await loadIntakeShellSummaries()

  return <TakeoffAppShell initialUploads={initialUploads}>{children}</TakeoffAppShell>
}
