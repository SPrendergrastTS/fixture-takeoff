import type { Metadata } from "next";

import { PageHeader } from "@/components/ui/page-header";
import { ThemeSettings } from "@/components/settings/theme-settings";

export const metadata: Metadata = {
  title: "Settings",
};

export default function SettingsPage() {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4 md:p-6">
      <PageHeader
        title="Settings"
        description="Personal preferences for this browser."
      />
      <div className="max-w-xl">
        <ThemeSettings />
      </div>
    </div>
  );
}
