# Markdown & Screenshot Editor

```sh
docker compose up --build
```

Or use Node **24.13.0** and run:

```sh
npm start
```

Open **http://localhost:3000**. Run either command from this directory. On an empty database, the app imports the three supplied guides and a combined **Product Operations Handbook**, including the 4K and tall screenshots.

`npm start` installs missing dependencies, installs the pinned Chromium browser if needed, builds the UI, and starts the server. The first installation needs internet access; the running app uses local assets and storage. On Linux, Chromium also needs its system libraries (`npx playwright install --with-deps chromium`). Docker includes them.

## Using the editor

- Write in a single rich text surface. Markdown shortcuts include `# `, `> `, `- `, `1. `, `**bold**`, `*italic*`, inline backticks, fenced code, and links. The toolbar also provides headings, lists, tables, and links.
- Insert images with the image button, clipboard paste, or drag and drop. Click an image to draw rectangles, ellipses, arrows, text, blur regions, and crops. Select an annotation to move, resize, or delete it; double-click text to edit it. `Esc` or **Done** returns to writing.
- `Ctrl/Cmd+Z` and `Ctrl/Cmd+Shift+Z` undo and redo. While editing an image, these shortcuts affect that image only.
- Use the sidebar to create, search, rename, duplicate, and delete documents. **Import markdown** accepts a `.md` file and selected images. The adjacent folder button imports a document folder with its `images/` directory.
- Changes save automatically. Failed saves retain a local recovery draft; a revision conflict offers **Save as a copy**, preserving the other tab's work.
- **Export PDF** captures the saved text and image edits at that moment. Keep editing and download the PDF from the export panel when ready. Exports remain available after reloading; a retry uses the original export snapshot.
- **Version history** saves named snapshots and previews both historical text and image edits. Changed documents also get an idle snapshot after about a minute. Restoring first saves a **Before restore** snapshot.

## Storage and architecture

The app runs as one Node process with Fastify and SQLite in WAL mode. The server serves the built React shell; ProseMirror owns the document surface. Markdown remains portable: images use `![alt](/assets/<assetId>)`, while crop and annotation data live in separate asset records.

`packages/shared` defines the versioned edits schema, geometry, pixel crop rules, and SVG renderer used by both the editor and PDF output. Immutable original images are content addressed; asset records provide independent editable copies. The image UI uses previews of at most 4096 pixels on the long edge. PDF export crops and bakes blur at native resolution with sharp, then draws vector annotations in Chromium. Document and annotation text remain selectable.

The SQLite export queue limits parallel rendering, shares one Chromium instance, creates a fresh context per job, retries a failure once, and recovers interrupted jobs on startup. Completed exports are cached by snapshot and renderer inputs. Old export files are cleaned up on startup and hourly; source images and version assets are retained.

Runtime files are in `data/`, which is ignored by Git. Docker stores that directory in the `editor-data` named volume. Back up the entire directory with the server stopped to include the database, original images, and derived files.

## Commands

| Command                                  | Purpose                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| `npm start`                              | Install as needed, build, and start the full app                         |
| `npm run build`                          | Check strict TypeScript and build the browser app                        |
| `npm run lint`                           | ESLint and formatting checks                                             |
| `npm test`                               | Geometry, markdown, autosave, API, and real PDF tests                    |
| `npm run check`                          | Build, lint, and all Vitest tests                                        |
| `npm run test:e2e`                       | Build and run the Chromium interaction tests                             |
| `npm run test:load`                      | Run 12 uncached exports while measuring document saves and server memory |
| `npm run verify:pdf -- file.pdf 10 SAML` | Check figure count/bounds, heading pagination, and selectable text       |
| `npm run format`                         | Format source files                                                      |
| `npm run dev`                            | Watch the API server on port 3000                                        |
| `npm run dev:web`                        | Run Vite with API proxying on port 5173                                  |

The PDF determinism test performs three uncached renders and compares bytes, page text, image placements, drawing operations, and rasterized page hashes. It also checks the combined fixture before and after crops and annotations. PDF verification uses PDF.js and its optional native canvas support. Browser failures retain traces and screenshots in `test-results/`.

For development, run `npm start` once, stop it, then use `npm run dev` and `npm run dev:web` in separate terminals. CI runs the full checks, browser flows, and load test.

## Configuration

Set environment variables before starting the server, or add them under `environment` in `compose.yaml`.

| Variable                 | Default     | Purpose                                                |
| ------------------------ | ----------- | ------------------------------------------------------ |
| `PORT`                   | `3000`      | HTTP port                                              |
| `HOST`                   | `0.0.0.0`   | Listening interface                                    |
| `DATA_DIR`               | `data`      | Storage directory, relative to the project or absolute |
| `UPLOAD_LIMIT_MB`        | `30`        | Maximum image upload size                              |
| `IMAGE_PIXEL_LIMIT`      | `300000000` | Maximum decoded image pixel count                      |
| `EXPORT_CONCURRENCY`     | `3`         | Maximum simultaneous renders, capped at 8              |
| `EXPORT_TIMEOUT_MS`      | `120000`    | Per-job rendering timeout                              |
| `EXPORT_CACHE`           | enabled     | Set `0` to force real renders                          |
| `EXPORT_RETENTION_HOURS` | `168`       | Retention for completed/failed exports                 |

## Where to change things

| Change                                         | Location                                |
| ---------------------------------------------- | --------------------------------------- |
| Colors, type, spacing, radii, print theme      | `apps/web/src/tokens.css`               |
| Workspace layout and library/history/export UI | `apps/web/src/App.tsx`, `styles.css`    |
| Markdown nodes, parser, serializer             | `apps/web/src/editor/markdown.ts`       |
| Input rules, commands, tables, uploads         | `apps/web/src/editor/editor.tsx`        |
| Screenshot interaction tools                   | `apps/web/src/editor/Screenshot.tsx`    |
| Annotation schema, coordinate math, SVG        | `packages/shared/src/index.ts`          |
| Serialized saves and recovery drafts           | `apps/web/src/persistence.ts`           |
| API routes and validation                      | `apps/server/src/app.ts`, `errors.ts`   |
| Database schema and version operations         | `apps/server/src/db.ts`, `documents.ts` |
| Image validation, preview, blur, crop          | `apps/server/src/assets.ts`             |
| PDF markup and pagination                      | `apps/server/src/html.ts`               |
| Queue, browser lifecycle, PDF normalization    | `apps/server/src/exports.ts`, `pdf.ts`  |
| Sample documents                               | `fixtures/sample/`, `fixtures/samples/` |

Fonts are bundled under `public/fonts/` with their SIL Open Font License files. See [NOTES.md](NOTES.md) for tradeoffs and follow-up work.
