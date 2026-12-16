FROM node:20-alpine

# Alpine doesn't ship timezone data by default — needed so the TZ env var
# actually affects what "daily" means for the digest email's schedule.
RUN apk add --no-cache tzdata

WORKDIR /app

COPY package*.json ./
RUN npm install --production

COPY . .

EXPOSE 3000

CMD ["node", "server.js"]
