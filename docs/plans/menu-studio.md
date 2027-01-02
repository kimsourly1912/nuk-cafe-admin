# Menu Studio: menus, posters and posts from the cafe's own menu

Status: step 1 built on 2027-01-02 ([D345](../decisions.md#d345-menu-studio-a-free-canvas-filled-from-the-menu-the-files-made-in-the-browser-2027-01-02)). On staging, off in production (`NUXT_PUBLIC_MENU_STUDIO`).

An owner picks a template that is already filled with the cafe's menu, changes anything on a free canvas, and downloads a PDF, PNG or JPG. It is **not** the 3D Studio ([studio-builder](studio-builder.md)): no shared editor code, page, table or switch.

## Rules

- **Names and prices are never typed.** A menu block keeps a category's and its items' ids and how they look. The page reads `GET /admin/menu/paper`: published items in active categories at their normal price, sold out or not, whatever the time of day or the promotion.
- **An item hidden or deleted later is left out** when drawn, and the editor says how many, with **Remove from this design**.
- **A design holds no address and no markup**: `menuDesignContentSchema` takes lists of known fonts, shapes, stickers and sizes, numbers within ranges, `#rrggbb` or a palette token, plain text of 300 characters, 150 things and 64 KB.
- **Text never under 2 mm** (capitals, on every paper). Photos go first, then the last items; the editor says how many.
- **A post** (square, story) shows the first category only.
- Who may change promotions may use it: `menu:read` and `menu:write`. All plans, for now.

## How it is made

| Part | Where |
|---|---|
| The page, one drawing for screen, previews, Print and files: always laid out 1000px wide, then scaled | `app/features/menu-designs/components/DesignPage.vue`, `design-page.css` |
| Fitting the menu (pure), and the browser that measures | `utils/layout.ts`, `utils/measure.ts`, `utils/templates.ts` |
| Undo, gestures, another size | `useDesignEditor`, `utils/{history,gestures,resize}.ts` |
| Saving: 3 seconds after the last change, 409, a lost answer | `useDesignSaving` |
| Files: the page in an SVG picture, on a canvas; the PDF's 5 objects | `utils/export.ts`, `utils/pdf.ts`, loaded when Download is pressed |
| Print: the browser's own, real text | `components/PrintSheet.vue` |
| Fonts with their licenses, loaded only here | `app/features/menu-designs/fonts/` |
| Server | `server/features/menu-designs/`, `server/features/menu/paper.*`, contract `shared/contracts/menu-designs.ts` |

**Safari.** It reports the SVG picture ready before its photos and fonts are, and without `decoding="sync"` it never drew the photos at all (seen in WebKitGTK 2.52). So the picture is drawn small until two drawings are the same and differ from one with the photos hidden; if they never do, the dialog names the photos.

## Step 2 (not started)

- The owner's own pictures: uploaded and re-encoded as menu photos are, owned by the cafe, named by id in a design, kept while a design names them.
- Decide first: how many pictures a cafe keeps, and whether deleting one is refused while a design uses it.

## Before production

- The rows in [not proven yet](../not-proven-yet.md): an iPhone, a printer, the QR code.
- The [open question](../open-questions.md) on the QR code of a cafe with several branches.
- Write the assistant's help page (it must not link to a page that is switched off).

Later, not planned: several pages, working together, animations, AI, files made by the server, a Khmer name field on items.
