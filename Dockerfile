# VNG Notion intranet worker (Kmong 4261737). No dependencies, Node 22 only.
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production TZ=Asia/Kuala_Lumpur PORT=8614
# curl: Coolify's own health check runs curl/wget inside the container (the slim image has neither)
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY worker/package.json ./
COPY worker/src ./src
USER node
EXPOSE 8614
HEALTHCHECK --interval=30s --timeout=8s --start-period=30s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-8614}/health" > /dev/null || exit 1
CMD ["node", "src/index.mjs"]
