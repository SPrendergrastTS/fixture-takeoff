import type { Metadata } from "next";

import { FixtureIntakeWorkbench } from "@/components/fixture-intake/fixture-intake-workbench";

export const metadata: Metadata = {
  title: "Intake",
};

export default function IntakePage() {
  return <FixtureIntakeWorkbench />;
}

