FROM mcr.microsoft.com/playwright:v1.52.0-noble
WORKDIR /app
# The base image ships an older Node in /usr/bin. This one comes first on the PATH.
COPY --from=node:24.13.0-bookworm-slim /usr/local/bin/node /usr/local/bin/node
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright HOST=0.0.0.0
COPY package*.json ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci --include=dev
COPY . .
RUN npm run build && mkdir -p data && chown -R pwuser:pwuser /app
USER pwuser
EXPOSE 3000
CMD ["node", "--import", "tsx", "apps/server/src/index.ts"]
