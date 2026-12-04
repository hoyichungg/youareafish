FROM node:22-alpine AS build
WORKDIR /game
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable && ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install --frozen-lockfile
COPY . .
ARG VITE_PUBLIC_PLAYTEST=false
RUN pnpm build

FROM node:22-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 FISH_PROFILE_DIRECTORY=/game/.data/profiles
WORKDIR /game
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable && pnpm install --prod --frozen-lockfile
COPY --from=build /game/dist ./dist
COPY --from=build /game/dist-server ./dist-server
RUN mkdir -p /game/.data/profiles && chown -R node:node /game/.data
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || '8787') + '/health', {signal: AbortSignal.timeout(2500)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "dist-server/index.js"]
