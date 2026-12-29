# Vellum

A PDF reader, editor and redaction tool that runs entirely in the browser, built with **Angular 20** and **MuPDF WebAssembly**. Documents are opened, changed and saved in a Web Worker on the user's own device; none is ever uploaded. (The page itself loads its fonts from Google Fonts, as Lattice does.)

## What it does

- **Read.** Pages scroll in one column, at the window's width, a whole page, or any zoom (Ctrl and the wheel, or a pinch on a trackpad). Text can be selected and copied, links followed, and the document's bookmarks used as a table of contents. Find (Ctrl+F) steps through matches; Search, below, marks them.
- **Keys.** Page Up and Down, Space, Home, End and the up and down arrows scroll; left and right turn a page; Ctrl with +, - or 0 zooms; F3 goes to the next match; Ctrl+P prints; Ctrl+A selects the page being read.
- **Password-protected PDFs** open with their password.
- **Blackout and Erase.** Both remove what is underneath, not only cover it: letters, touched line drawings and image pixels, comments, links and form fields under the mark, and the second copy of the words that tagged PDFs keep for screen readers. Blackout then draws a box, with a label if wanted; Erase leaves none.
- **Search and redact.** Exact, case-sensitive and regular expression search over every page, and ready-made patterns for emails, phone numbers, SA ID and SSN, card numbers, account codes and IBANs, and amounts. A phrase is found across a line break too.
- **Edit text.** Click a line to replace it, or an empty spot to add text. A replacement's box grows to hold all of it.
- **Pages.** Reorder, rotate, duplicate, insert blank, download one, merge another PDF, delete.
- **Metadata.** See and edit the document's details, and scrub them with XMP, comments, form fields (flattened, so what they show stays), bookmarks, attachments and scripts.
- **A check after every redaction.** The stripped file is saved and reopened before any box is drawn, and each marked region is read again for text. The finished file's hidden data (details, bookmarks, comments, fields, tags) is then searched for the redacted words. Export stops the first time if either finds something. The panel shows the file's SHA-256.

## What to know before relying on it

- **Search reads text, not pictures.** Words in a scan or a photo are not found: draw over them. A regular expression, and so each ready-made pattern, looks within one line at a time.
- **The check reads text, not pictures.** Image pixels under a mark are removed, but the check does not look at them.
- **A drawn region takes everything it touches.** A letter or line drawing that is only partly inside goes whole, such as a table's border or a cell's shading. Marks made by Search take only the matched letters, but the same rule for drawings.
- **Redacted pages lose their picture descriptions**, since those can repeat redacted words.
- **Undo keeps the earlier versions in memory** until the document is closed. They are never part of the exported file.
- **An unlocked PDF is exported unlocked.** Vellum does not put the password back.
- **Copied text comes line by line**, in the order the file keeps it, which in some files is not the order it is read in.
- **Printing needs a browser that shows PDFs itself**, which most phone browsers do not. There, export the file and print it from another app.

## Design

Vellum follows Lattice's design language (Lattice's `docs/MODERN-LOOK.md`): the same colours, type, radii, shadows and controls, in `src/styles.css` and `tailwind.config.js` under the prefix `vl` for Lattice's `lt`, and the same Material Symbols. To add an icon, add its name to `tools/icons/symbols.json` and run `npm run icons`.

The logo is in `public/brand/` and `src/app/ui/logo.component.ts`. The wordmark is drawn on the grid of the Infer and Lattice wordmarks: letters 100 units high, a 16 unit line, round ends, square corners, 50 units from letter to letter. V and U would be the same letter in that alphabet, so the V keeps the U's stems and folds to a point at 45 degrees. The mark is that V on Lattice's tile, as Infer's is its N and Lattice's is its L.

## How the reader works

`src/app/workspace/pdf-canvas.component.ts` lays every page out as empty room and puts in only those near the window (`page-view.component.ts`), so a document's length costs little. Pages and thumbnails are drawn one at a time through `src/app/reader/page-loader.service.ts`, which drops whatever has been scrolled past. The words over each picture are invisible browser text, made in `src/app/reader/text-layer.ts`.

## Development

```bash
npm install
npm start        # http://localhost:4200
npm test         # the PDF engine's tests, against MuPDF itself
npm run build    # production build in dist/vellum
```

> **Licensing note:** Vellum uses [`mupdf`](https://www.npmjs.com/package/mupdf) (AGPL-3.0-or-later).
