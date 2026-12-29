# Vellum

Client-side PDF editor and true redaction studio powered by **Angular 20** and **MuPDF WebAssembly**.

All document rendering, true redaction, text editing, page manipulation, and metadata scrubbing happen 100% locally in a browser Web Worker — files never leave the user's device.

## Features

- **True Redaction (Blackout & Erase):** Uses MuPDF's native redaction engine (`REDACT_TEXT_REMOVE`, `REDACT_IMAGE_PIXELS`, `REDACT_LINE_ART_REMOVE_IF_TOUCHED`) to irreversibly strip underlying text glyphs, vector paths, and intersecting image pixels.
  - **Blackout:** Permanently strips content and burns a solid box (custom fill colors and exemption labels like `REDACTED`, `POPIA`, `CONFIDENTIAL`, `PRIVILEGED`).
  - **Erase:** Permanently strips underlying text, logos, and image pixels cleanly with no box left behind.
- **Search & Redact:** Exact, case-sensitive, and regex search across all pages plus one-click PII presets (Emails, Phone numbers, SA ID / SSN, Card numbers, Account / Ref, Monetary amounts) with batch **Blackout All** / **Erase All**.
- **In-Place Text Editing:** Click any detected text line to replace it directly in the PDF content stream (original glyphs are stripped and replacements are baked permanently via `doc.bake()`), or click anywhere to add new text blocks.
- **Page Management:** Collapsible thumbnail rail and full Page Organizer grid supporting reorder, rotate CW/CCW, duplicate, insert blank page, extract single page, merge another PDF, and delete.
- **Metadata Inspection & Scrubbing:** Inspect and edit Info dictionary fields or permanently scrub Info, XMP metadata streams, annotations, AcroForm fields, outlines, embedded attachments, and JavaScript, compacted with `garbage=4,clean,compress`.
- **Post-Redaction Verification:** Automatically re-opens the saved PDF buffer in MuPDF WASM to verify zero redacted terms or regions leaked, and computes the output SHA-256 hash.

## Development

```bash
npm install
npm start        # http://localhost:4200
npm test         # Vitest MuPDF WASM verification suite
npm run build    # Production bundle in dist/vellum
```

> **Licensing note:** Vellum uses [`mupdf`](https://www.npmjs.com/package/mupdf) (AGPL-3.0-or-later).
