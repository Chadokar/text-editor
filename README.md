# Markdown & Screenshot Editor

```sh
docker compose up --build
```

Or use Node **24.13.0** and run:

```sh
npm start
```

Open http://localhost:3000. First start installs dependencies and Chromium, builds the UI, and seeds the sample documents. Everything is local; runtime data is stored in `data/` (a named volume in Docker).
