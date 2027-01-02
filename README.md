# Vellum

A PDF reader, editor and redaction tool that runs entirely in the browser, built with **Angular 20** and **MuPDF WebAssembly**. Documents are opened, changed and saved in a Web Worker on the user's own device; none is ever uploaded. Everything the app needs, its fonts and text recognition included, is served with it, and nothing is fetched from anywhere else.

## What it does

- **Several files at once.** Each PDF opened has its own tab, with its own place, zoom, undo history and unsaved work. Closing one with work in it asks first. The start page can be gone back to with everything left open.
- **A ribbon that folds.** The tools are along the top, most of them in menus. Folded (the arrow at its end, or Ctrl+F1), only their names are left, which still open the same menus. Vellum remembers which way it was.
- **Read.** Pages scroll in one column, two side by side, or two side by side after a cover, at the window's width, a whole page, or any zoom (Ctrl and the wheel, or a pinch on a trackpad). Text can be selected and copied, links followed, and the document's bookmarks used as a table of contents. Bookmarks can be added, renamed and deleted. Find (Ctrl+F) steps through matches; Search, below, marks them. Pan moves the page by dragging it. Full screen leaves only the page; Esc leaves it.
- **Keys.** Page Up and Down, Space, Home, End and the up and down arrows scroll; left and right turn a page; Ctrl with +, - or 0 zooms; F3 goes to the next match; Ctrl+P prints; Ctrl+A selects the page being read.
- **Fill in forms.** While reading, type in a form's fields, tick its boxes and choose from its lists.
- **Make forms.** Put text boxes, tick boxes and lists of choices on any page, name them, and move or resize them. Fields a PDF came with can be changed the same way. Anyone can then fill them in, in any PDF program.
- **Mark up.** Highlight, underline or strike out words, in any colour, and comment on words or anywhere on a page. Each tool keeps its own colour; lines start black. They are saved as standard PDF annotations, which other readers can show and change, and carry no name.
- **Password-protected PDFs** open with their password.
- **Blackout and Erase.** Select words to mark them, or drag a box anywhere else (holding Shift starts a box on words). Both remove what is underneath, not only cover it: letters, touched line drawings and image pixels, comments, links and form fields under the mark, and the second copy of the words that tagged PDFs keep for screen readers. Blackout then draws a box, with a label if wanted; Erase leaves none.
- **Search and redact.** Exact, case-sensitive and regular expression search over every page, and ready-made patterns for emails, phone numbers, SA ID and SSN, card numbers, account codes and IBANs, and amounts. A phrase is found across a line break too.
- **Edit text.** Click a line to replace it, or an empty spot to add text. A replacement is set in the document's own font, at the same size and on the same line, if that font has the letters.
- **Sign.** Draw a signature or use a picture of one, with the paper taken out from behind it. It is never saved, and is forgotten when the window is closed.
- **Move what is staged.** Marks, text and signatures can be dragged, or moved with the arrow keys, until they are applied. Marks and signatures can be resized. Matches found by Search stay on their letters.
- **Either way round.** Upright and landscape pages can be mixed, and the opening zoom fits both where they stay readable. Pages whose words lie sideways or upside down are noticed, and Vellum offers to turn them. Scans are tried each way round when their text is recognised, and turned to the one that makes sense.
- **Scans.** Pages that are pictures of text are noticed, and their words can be recognised on the device, in English. They are laid unseen over the page, each letter over its own picture, so that they can be selected, searched and redacted.
- **Save.** In Chrome and Edge on a computer, Ctrl+S saves to the file that was opened. Vellum asks first if that would write over the unredacted original, take off a password, or undo a change made by something else. Export always makes a copy, and is what other browsers have.
- **Recovery.** If the window closes or the device stops before work is saved, Vellum offers it again next time.
- **Works offline, and installs.** After the first visit it opens with no connection. Installed from the browser, it has its own window, and can be chosen to open PDFs from the computer's files.
- **Pages.** Drag to reorder, rotate, duplicate, insert blank. Select several to move, download, save as pictures or delete together. A page that is copied, downloaded or joined to another document keeps its comments, links and form fields.
- **Join files and turn pictures into PDFs.** Convert, Make one PDF puts several PDFs and pictures together (JPG, PNG, HEIC, WebP, AVIF, GIF and BMP), in the order of their names. Pictures opened or dropped together become one PDF too, and either kind can be added to the PDF that is open, as one step to undo. A photo is shown the right way up and kept as it was taken, without the place, time and phone it records.
- **Crop.** Drag a box round what to keep, for one page or all of the same size. The rest is either hidden, as other PDF programs do it, or taken out of the file. A page that arrives cropped can be shown whole again.
- **Take the images out.** The images in a PDF, all of them or one page's, in a ZIP. A JPEG comes out just as it was put in; others become PNGs, with what is see-through kept so.
- **Convert several files.** Any number of PDFs and pictures into PDFs, smaller PDFs, JPGs or PNGs in one go, without opening them. A file that cannot be converted is passed over, and the list says why.
- **Export another way.** A smaller PDF, at one of two sizes, each worked out and shown before it is downloaded. Or pages as JPG or PNG, for a screen or for print, several of them in a ZIP. Or several PDFs: one for every few pages, for ranges you type, or for each bookmark. Or a copy that is flattened, opens only with a password (AES-256), or both.
- **Metadata.** See and edit the document's details, and scrub them with XMP, comments, form fields (flattened, so what they show stays), bookmarks, attachments and scripts.
- **A check after every redaction.** The stripped file is saved and reopened before any box is drawn, and each marked region is read again for text. The finished file's hidden data (details, bookmarks, comments, fields, tags) is then searched for the redacted words. Export stops the first time if either finds something. The panel shows the file's SHA-256.

## What to know before relying on it

- **Search reads text, not pictures.** Words in a scan or a photo are not found until they are recognised, and Search says so when a page is a picture.
- **Recognised text can be wrong.** A misread name is a name that Search does not find. Look over every page of a scan before sharing it, and draw over what was missed. Handwriting, other languages and pages lying on their side are read badly: turn a page upright first.
- **Unsaved work is kept in the browser's storage**, unencrypted, and until a redaction is applied that includes what it is to remove. It is deleted once the work is saved, exported or closed, or after seven days at the next visit. The start page has a switch for it, to turn off on a shared computer. An unlocked PDF is never kept.
- **Text recognition needs a connection the first time**, for about 7 MB. After that it works offline.
- **Search looks line by line.** A regular expression, and so each ready-made pattern, looks within one line at a time.
- **The check reads text, not pictures.** Image pixels under a mark are removed, but the check does not look at them.
- **A drawn region takes everything it touches.** A letter or line drawing that is only partly inside goes whole, such as a table's border or a cell's shading. Marks made by Search take only the matched letters, but the same rule for drawings.
- **The document's own font may lack a letter.** A PDF carries only the letters it uses, and Vellum knows those it can see on the page. If one is missing, or the font is of a kind that cannot be reused, the words are set in a standard font of the same weight and slope, and Vellum says so first. Text does not flow: a longer line does not push the next one down.
- **Form fields and mark-up change the file at once**, with undo. Redactions, text and signatures wait to be applied. Scrubbing happens only when there is something to redact, and deletes highlights and comments with the rest.
- **Forms made here are plain ones.** There are no option buttons, calculations, required fields or digital signature fields. Fields are set in Helvetica, which has no Greek, Cyrillic, Arabic or Asian letters. Locked fields cannot be changed.
- **Forms that calculate do not.** Scripts in a form are not run, so totals must be typed in.
- **A signature here is a picture**, not a digital certificate. Changing a PDF that has a digital signature makes that signature invalid, as it should. Signing or typing over a field that has a coloured background fixes that field as it is.
- **Redacted pages lose their picture descriptions**, since those can repeat redacted words.
- **A smaller PDF is smaller by its pictures.** They are brought down to the detail that shows at their size on the page. A file that is mostly words has little to save, and Vellum says so. Black and white scans and pictures in printing inks are left as they are.
- **Cropping that hides is not redaction.** What is outside the box stays in the file, and anyone can bring it back. "Remove the rest" takes out words, picture pixels, comments and form fields, and checks that no words are left. A line drawing that crosses the edge stays in the file whole, though only the part inside shows.
- **Flattening is not a lock.** It fixes form answers and mark-up into the page, where a PDF editor can still change them, as it can any page. What comments say, and files pinned to a page, are left out of the copy.
- **A forgotten password cannot be recovered.** One cannot have a comma in it, which MuPDF does not take. Someone who has the password can do anything with the file.
- **Files split from a PDF have no bookmarks.** A new bookmark goes at the top level, in the order of the pages, and leads to the top of its page.
- **Joined files bring their pages, not their bookmarks.** Only those of the first PDF are kept, and not when a picture comes before it. A form field whose name is taken is given another.
- **HEIC photos need a connection the first time** in browsers that cannot read them (all but Safari), for about 2 MB. HEIC, WebP, AVIF, GIF and BMP pictures are turned into JPEGs; an animation gives its first picture.
- **Images come out whole.** An image the page shows only part of, or that is covered by something, is taken out with all of it. An image hidden by a redaction that was applied is not: that is gone from the file. Drawings made of lines are not images, and very small images set straight into a page's text are not found.
- **Only the tab in front is at work.** Another tab is loaded again when it is shown, which takes a moment for a very large file. Vellum shows one at a time, not two beside each other.
- **Converting several files skips those with a password.** Open them one by one instead.
- **On an iPhone there is no real full screen**, which Safari does not offer there. Everything but the page still goes.
- **Undo keeps the earlier versions in memory**, for every open tab, until the document is closed. They are never part of the exported file.
- **An unlocked PDF is exported unlocked.** Vellum does not put the password back.
- **Copied text comes line by line**, in the order the file keeps it, which in some files is not the order it is read in.
- **Printing needs a browser that shows PDFs itself**, which most phone browsers do not. There, export the file and print it from another app.

## Design

Vellum follows Lattice's design language (Lattice's `docs/MODERN-LOOK.md`): the same colours, type, radii, shadows and controls, in `src/styles.css` and `tailwind.config.js` under the prefix `vl` for Lattice's `lt`, and the same Material Symbols. To add an icon, add its name to `tools/icons/symbols.json` and run `npm run icons`.

The logo is in `public/brand/` and `src/app/ui/logo.component.ts`. The wordmark is drawn on the grid of the Infer and Lattice wordmarks: letters 100 units high, a 16 unit line, round ends, square corners, 50 units from letter to letter. V and U would be the same letter in that alphabet, so the V keeps the U's stems and folds to a point at 45 degrees. The mark is that V on Lattice's tile, as Infer's is its N and Lattice's is its L.

## How the reader works

The engine holds one document at a time. `PdfStudioService` keeps everything about the others (their bytes, staged work, history and place) in `Parked`, and loads one again when its tab is chosen. Work that should not get in the reader's way, such as converting several files, has an engine of its own (`src/app/engine/side-engine.ts`). The ribbon's buttons are listed in `src/app/workspace/tools.ts`, and what their menus do in `ribbon-bar.component.ts`.

`src/app/workspace/pdf-canvas.component.ts` lays every page out as empty room and puts in only those near the window (`page-view.component.ts`), so a document's length costs little. Pages and thumbnails are drawn one at a time through `src/app/reader/page-loader.service.ts`, which drops whatever has been scrolled past. The words over each picture are invisible browser text, made in `src/app/reader/text-layer.ts`.

The parts kept for offline use are listed in `ngsw-config.json`. `firebase.json` must go on serving `ngsw-worker.js` and `ngsw.json` uncached, or people would be left on an old version.

## Development

```bash
npm install
npm start        # http://localhost:4200
npm test         # the PDF engine's tests, against MuPDF itself
npm run build    # production build in dist/vellum
```

> **Licensing note:** Vellum uses [`mupdf`](https://www.npmjs.com/package/mupdf) (AGPL-3.0-or-later). HEIC photos are read by [`libheif-js`](https://www.npmjs.com/package/libheif-js) (LGPL-3.0), served unchanged as a file of its own in `/heif` with its licence.
