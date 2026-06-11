FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Ensure uploads directory exists
RUN mkdir -p public/uploads

EXPOSE 4000

USER node

CMD ["node", "dist/index.js"]
