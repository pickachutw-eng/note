FROM node:24-slim
WORKDIR /app/ai-service
COPY ai-service/package*.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY assets/js/ /app/assets/js/
COPY ai-service/*.mjs ./
USER node
CMD ["node", "server.mjs"]
