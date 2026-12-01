FROM node:24-bookworm-slim AS build
WORKDIR /app/arena
COPY arena/package*.json ./
RUN npm ci --omit=dev
COPY arena/src ./src
COPY arena/public ./public
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/arena/ ./
USER node
EXPOSE 4173
CMD ["node", "src/server.mjs"]
