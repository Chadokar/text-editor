# Decisions and tradeoffs

- All source, fixtures, build output, runtime files, and repository metadata live under `editor/`. The original assignment and provided samples outside this directory are read-only inputs.
- Use Node 24.13.0 LTS, pinned dependency versions, npm workspaces, direct ProseMirror, SQLite, SVG, sharp, and Chromium. No editor or canvas wrapper.
- `tsx` is the only extra runtime utility: it runs strict TypeScript on Node without maintaining a second server build graph.
- The first sample is the default document; all three provided samples are bundled and seeded. A combined stress fixture includes the 4K and tall screenshots.
- Phase validation and any environment limitations are recorded below as work progresses.
