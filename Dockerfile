FROM node:22-bookworm-slim

ENV NODE_ENV=production

WORKDIR /app

COPY backend/package*.json ./backend/
WORKDIR /app/backend
RUN npm install --omit=dev

COPY backend/ ./
COPY commands/ /app/commands/

EXPOSE 3000

CMD ["node", "server.js"]
