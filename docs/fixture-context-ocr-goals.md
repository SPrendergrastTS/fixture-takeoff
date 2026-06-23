# Fixture Context OCR Goals

## Lite OCR Now

1. Keep upload cheap: uploads save files and metadata first; OCR only runs when the user asks for it from the Files view.
2. Target only files already marked `needs_ocr`, starting with image-only PDFs that have no usable text layer.
3. Render bounded whole-page PNGs for OCR with conservative page and file limits so one drawing set cannot stall the app.
4. Ask vision for transcription only. Do not infer fixtures, symbols, legends, quantities, or spatial relationships in the lite pass.
5. Cache recovered text in the existing project-context manifest and text blobs so the same file is not OCR'd repeatedly.
6. Re-run fixture extraction after OCR and refresh dependent bid/procurement state from the updated project context.
7. Show clear Files-tab state: which files still need OCR, when OCR is running, and how many pages/lines were recovered.

## Heavy OCR / Vision Later

1. Page tiling for large architectural drawings, with cost and runtime caps.
2. Drawing-symbol recognition tied to legends, schedules, and fixture tags.
3. Spatial fixture matching across plans, reflected ceiling plans, schedules, and addenda.
4. Fixture image extraction from sheets/specs with rejection of charts, diagrams, tables, logos, and text crops.
5. Multi-pass conflict resolution when OCR text disagrees with schedule rows or manufacturer spec sheets.
6. Confidence scoring and review queues for OCR-derived fields that affect required model configuration.
7. Per-project OCR budget controls, resumable jobs, and progress streamed by page.
