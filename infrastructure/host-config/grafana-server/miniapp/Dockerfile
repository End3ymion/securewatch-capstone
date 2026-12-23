# SecureWatch Mini App
FROM node:22-alpine
WORKDIR /app
COPY server.js alerts.json tenants.example.json ./
COPY public ./public
# folder for saved answers/settings, owned by the unprivileged "node" user
RUN mkdir -p /app/data && chown node:node /app/data
USER node
ENV NODE_ENV=production PORT=8080 DATA_DIR=/app/data
CMD ["node", "server.js"]
