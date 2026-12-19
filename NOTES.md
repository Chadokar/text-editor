# Decisions and tradeoffs

- Direct ProseMirror keeps markdown parsing, keyboard behavior, and image node views explicit. Images are block nodes: an inline image splits a paragraph into paragraph/image/paragraph siblings, and images written inside a heading or table move below it with the text and columns kept. The editor and the PDF share this rule. Serialization normalizes whitespace and markdown syntax rather than preserving the original byte formatting.
- Image coordinates always refer to the original, oriented image. Shared geometry and SVG rendering keep annotations stable when a crop changes. Both preview and export use the same integer pixel crop boundaries.
- SQLite WAL is enough for a local, single-process application. The durable export table provides bounded concurrency and restart recovery without a separate queue service. Multiple server instances sharing the same data directory are outside this design.
- The server creates three PDFs at a time and queues the rest. More parallel renders finish a burst sooner but use more memory, mostly in Chromium. Three is more than twice as fast as one, while six saves only a few more seconds for nearly twice the Chromium memory. `EXPORT_CONCURRENCY` changes the limit. Measured with 12 simultaneous, uncached exports of the 12-page handbook while another document kept saving (8-core laptop, 24 GB RAM, one run per setting; the total includes checking the PDFs):

  | PDFs at a time  | Total time | Slowest save | Server peak memory | Chromium peak memory |
  | --------------- | ---------- | ------------ | ------------------ | -------------------- |
  | 1               | 35 s       | 73 ms        | 461 MiB            | 184 MiB              |
  | **3 (default)** | 15 s       | 63 ms        | 490 MiB            | 364 MiB              |
  | 6               | 12 s       | 63 ms        | 573 MiB            | 670 MiB              |

- Original blobs are immutable and deduplicated. Independent asset records keep edits from leaking between copied images. Version snapshots retain markdown and every referenced asset's edits; restore creates a pre-restore snapshot and advances revisions. Automatic snapshots are taken by the server in the same transaction as the text or image edit that replaces them, so closing the tab or switching documents cannot skip one.
- The editor and PDF share one theme: Newsreader for headings, Stack Sans Text for body text, and JetBrains Mono for code. Annotation text keeps Inter so saved annotations retain the metrics they were placed with.
- The document name is stored separately from the Markdown. It follows the first level-one heading until someone renames it, so the page does not repeat the title and the Markdown is never rewritten.
- Document and image saves share one serialized saver. Network and server errors retry with backoff; validation errors and conflicts wait for a decision. Unsaved work stays in a local recovery draft. A rejected revision counts as a conflict only when the server holds different content, so a save whose response was lost to a reload does not raise a false one.
- Image handles and outlines use screen pixels, while saved geometry stays normalized to the original image. Controls therefore stay usable on 4K and very tall captures.
- Color, table size, and code language use in-page controls rather than native pickers, which differ between browsers and can cover the document. Custom colors preview live and are stored as one undo step.
- Blur is applied to the image layer; vector shapes and text sit above it. Exports contain the cropped, blurred native-resolution derivative. The original image is not included as a hidden PDF layer. The downscaled SVG preview and sharp's native Gaussian blur can differ slightly at raster boundaries.
- Very tall screenshots shrink to fit a single PDF page. This preserves the full capture and prevents page splits, at the cost of readable detail. Cropping to the relevant section improves readability.
- Chromium, Playwright, Node, dependencies, and bundled fonts are pinned. PDF dates, metadata, trailer IDs, and Chromium's generated accessibility IDs are normalized; table header references remain intact. Renderer/theme/font changes invalidate the export cache. Determinism is checked with caching disabled. Byte identity across different operating systems is not guaranteed.
- `tsx` is the additional runtime utility: it runs the strict TypeScript server without a separate server compilation step. All typefaces are bundled locally under the SIL Open Font License.

## Limits and next improvements

- Imports support local relative image paths and selected files/folders. Remote images are not fetched. Broader import support for reference-style image paths and complex image filenames would be useful.
- Tables use inline cell content and normalize to a rectangular GFM table. Merged cells and block content inside cells are not supported.
- Version previews mark changed blocks and images rather than individual words. Word-level comparison and document folders would be useful next additions.
- Annotations can be added, moved, and deleted from the keyboard, but selecting an existing annotation requires a pointer.
- Recovery drafts live in one browser. Offline work is not available on another device until it syncs.
- Original blobs and assets are retained for history safety. Export files expire; long-lived installations will need an explicit retention policy for document history and unused source assets.
