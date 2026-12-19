# Markdown & Screenshot Editor

```sh
docker compose up --build
```

Or use Node **24.13.0** and run:

```sh
npm start
```

The configured URL is http://localhost:3000. The npm startup script installs dependencies and Chromium before building the UI and starting the server. Runtime data is configured for `data/` (a named volume in Docker).

The application is under development. The server entry point and core editor features are not implemented yet, so the startup commands do not currently launch a working application. See [NOTES.md](NOTES.md) for the current status.
