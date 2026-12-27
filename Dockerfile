FROM node:26-alpine AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.ts ./
COPY scripts ./scripts
COPY public ./public
COPY src ./src
RUN npm run build

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production WEB_DIR=/app/web PACKS_DIR=/packs AREAS_DIR=/areas
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/src ./src
COPY --from=web /app/dist ./web
COPY --from=protomaps/go-pmtiles:v1.31.2 /go-pmtiles /usr/local/bin/pmtiles
RUN mkdir /packs /areas && chown node /areas
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --start-period=20s CMD wget -qO /dev/null http://127.0.0.1:3000/api/info
CMD ["node", "src/main.ts"]
