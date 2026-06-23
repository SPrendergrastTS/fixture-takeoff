import { redirect } from "next/navigation";

export default async function DrawingReviewRedirect({
  params,
}: {
  params: Promise<{ uploadId: string }>;
}) {
  const { uploadId } = await params;
  redirect(`/${encodeURIComponent(uploadId)}/review`);
}
