FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
EXPOSE 3000
HEALTHCHECK CMD wget -qO /dev/null "http://127.0.0.1:${PORT:-3000}/api/v1/health" || exit 1
CMD ["node", "dist/server.cjs"]
