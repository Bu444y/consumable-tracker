FROM node:20-alpine

RUN apk add --no-cache python3 make g++ \
    && mkdir -p /app/data

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev \
    && apk del python3 make g++

COPY server.js db.js ./
COPY public ./public

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/app/data

EXPOSE 3000

VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "server.js"]
