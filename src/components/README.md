# Component layout

Components are grouped by domain. The four ui-primitive families come from shadcn/ui
(`ui/`); everything else maps to a feature area.

```
components/
├── ui/                  # shadcn primitives (button, dialog, input, ...)
├── assistant/           # chat shell, message body, help strip, panel targets
├── properties/          # add-property dialog, garage news article, ...
├── property/            # (in progress) profile, tabs, sections for a single property
├── supplier/            # (in progress) supplier-* files currently flat at the root
├── maps/                # (in progress) google-map, spothero-map, additional-locations
└── *.tsx                # files awaiting their domain folder
```

The flat files at the repository root are scheduled for relocation into the per-domain
folders above. New files should always go into a domain folder; do not add new files at
the top level.

When moving an existing file:

1. `mv src/components/old-name.tsx src/components/<domain>/new-name.tsx`
2. Update every importer via search-and-replace.
3. Type-check (`pnpm typecheck`) before committing — the move is otherwise opaque to ESLint.
