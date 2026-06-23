# Takeoff

Upload architectural PDFs, extract lighting fixture schedules with AI, enrich manufacturer data, and commit reviewed takeoffs.

## Stack

- **Next.js 16** (App Router) + **React 19** + **TypeScript**
- **Clerk** auth, local JSON temp DB, **OpenAI**, **Playwright** (headless OEM browse)

## Run Locally

```bash
pnpm install
cp .env.example .env.local
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

```bash
pnpm test   # unit tests
pnpm build  # production build
```

## Routes

- `/` - fixture intake workbench, recent projects, schedule review, spec search, and bid comparison
- `/intake` - redirects to the intake workbench
- `/[uploadId]/review` - drawing extraction review for older upload records
- `/pdf-viewer` - PDF viewer used by spec-sheet and fixture links
- `/settings` - application settings

## Environment

OpenAI credentials are loaded only from Azure Key Vault. By default, the app reads secret
`procurement-openai-key` from `TS-Procurement-Keyvault`. Override with
`AZURE_KEY_VAULT_NAME`, `AZURE_KEY_VAULT_URL`, or `AZURE_KEY_VAULT_OPENAI_SECRET_NAME`.
Key Vault auth uses Azure's default credential chain.

Local intake data is stored under the app's local storage root unless `TAKEOFF_STORAGE_DIR`
is set. See `.env.example` for required and optional variables.
"# fixture-takeoff" 
