# Decisions and tradeoffs

- The workspace separates shared image-edit geometry and SVG rendering from the web app and server. Annotation coordinates refer to the original image so cropping does not move them.
- `tsx` runs the TypeScript server directly, avoiding a separate server build step.
- The supplied sample documents and images are bundled as local fixtures.

## Current limitations

The project currently contains the workspace scaffold and shared image-edit helpers. Document editing, persistence, the screenshot editing interface, PDF export, and version history are not implemented yet. Build, lint, and test validation is incomplete.
