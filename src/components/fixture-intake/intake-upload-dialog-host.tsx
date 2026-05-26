"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";

import {
  IntakeUploadDialog,
  type IntakeUploadDialogSubmit,
} from "@/components/fixture-intake/intake-upload-dialog";
import {
  submitIntakeUpload,
  subscribeIntakeUploadDialogOpen,
} from "@/lib/fixture-intake/events";

export function IntakeUploadDialogHost() {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    return subscribeIntakeUploadDialogOpen(() => setOpen(true));
  }, []);

  function handleSubmit(payload: IntakeUploadDialogSubmit) {
    setBusy(true);
    submitIntakeUpload(payload);
    setOpen(false);
    setBusy(false);
    if (pathname !== "/intake") {
      router.push("/intake");
    }
  }

  return (
    <IntakeUploadDialog
      open={open}
      onOpenChange={setOpen}
      onSubmit={handleSubmit}
      busy={busy}
    />
  );
}