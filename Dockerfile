# Private Cloud Run image: synthetic data, in-memory graph, no API key. See docs/CLOUD-RUN.md.
FROM node:22.18.0-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/packs/water/package.json packages/packs/water/
COPY packages/modules/specs/package.json packages/modules/specs/
COPY packages/modules/root-cause/package.json packages/modules/root-cause/
COPY apps/server/package.json apps/server/
RUN npm ci --omit=dev
# the documents tool's semantic fallback model, fetched at build so a running instance never downloads anything (packages/core/kg/embed.mjs)
RUN node -e "import('@huggingface/transformers').then(({ pipeline }) => pipeline('feature-extraction', 'nomic-ai/nomic-embed-text-v1.5', { dtype: 'q8' }))"
ENV WWOS_EMBED=1
COPY src ./src
COPY packages ./packages
COPY apps ./apps
COPY web ./web
COPY skills ./skills
ENV WWOS_HOST=0.0.0.0
USER node
CMD ["node", "apps/server/server.mjs"]
