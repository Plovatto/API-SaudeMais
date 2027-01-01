FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS models
ARG TRANSLATION_MODELS=true
WORKDIR /app
COPY scripts/fetch-translation-models.mjs ./scripts/
COPY src/translation/bergamot/translation-models.manifest.json ./src/translation/bergamot/
RUN mkdir -p translation-models && if [ "$TRANSLATION_MODELS" = "true" ]; then node scripts/fetch-translation-models.mjs translation-models; fi

FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS runtime
ENV NODE_ENV=production PORT=8080 NODE_OPTIONS=--enable-source-maps TRANSLATION_MODELS_DIR=/app/translation-models
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=models /app/translation-models ./translation-models
COPY drizzle ./drizzle
COPY deploy ./deploy
USER node
EXPOSE 8080
CMD ["node", "dist/server.js"]
