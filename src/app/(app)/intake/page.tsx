import { redirect } from "next/navigation";

type SearchParams = Record<string, string | string[] | undefined>;

export default async function IntakeRedirect({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const nextParams = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      for (const item of value) nextParams.append(key, item);
    } else if (typeof value === "string") {
      nextParams.set(key, value);
    }
  }

  const query = nextParams.toString();
  redirect(query ? `/?${query}` : "/");
}
