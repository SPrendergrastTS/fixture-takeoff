# Takeoff — lighting fixture schedule extraction

Upload architectural PDFs, extract lighting fixture schedules with AI, enrich manufacturer data, and commit reviewed takeoffs.

## Stack

- **Next.js 16** (App Router) + **React 19** + **TypeScript**
- **Clerk** auth, **Prisma** + SQLite, **OpenAI**, **Playwright** (headless OEM browse)

## Run locally

```bash
pnpm install
cp .env.example .env.local
pnpm db:migrate:dev
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

```bash
pnpm test   # unit tests
pnpm build  # production build
```

## Routes

- `/` — upload PDF + recent uploads list
- `/[uploadId]/review` — extraction progress, review table, commit

## Environment

See `.env.example` for required and optional variables.
