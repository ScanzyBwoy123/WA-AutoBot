FROM node:22-bookworm-slim

ENV NODE_ENV=production

WORKDIR /app
COPY . .

WORKDIR /app/backend
RUN npm install --omit=dev

EXPOSE 3000

CMD ["node", "server.js"]
