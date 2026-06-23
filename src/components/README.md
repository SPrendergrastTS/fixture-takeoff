# Component layout

Components are grouped by domain. Shared primitives live in `ui/`; everything else
belongs to the feature area that owns the behavior.

```
components/
├── drawings/            # drawing upload, extraction review, enrichment review
├── fixture-intake/      # project intake, bid leveling, fixture tables
├── pdf-viewer/          # in-app PDF viewing
├── settings/            # app settings panels
└── ui/                  # shared shadcn/base primitives
```

New feature components should go into the owning domain folder. Keep top-level
component files for app-wide shell/navigation only.

When moving an existing file:

1. `mv src/components/old-name.tsx src/components/<domain>/new-name.tsx`
2. Update every importer via search-and-replace.
3. Type-check (`pnpm typecheck`) before committing — the move is otherwise opaque to ESLint.
