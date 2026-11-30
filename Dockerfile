# VNG Notion intranet worker (Kmong 4261737). No dependencies, Node 22 only.
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production TZ=Asia/Kuala_Lumpur PORT=8614
COPY worker/package.json ./
COPY worker/src ./src
USER node
EXPOSE 8614
HEALTHCHECK --interval=30s --timeout=8s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8614)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/index.mjs"]
