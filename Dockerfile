FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

ARG VITE_CLERK_PUBLISHABLE_KEY
ENV VITE_CLERK_PUBLISHABLE_KEY=$VITE_CLERK_PUBLISHABLE_KEY

RUN npm run build

ENV NODE_ENV=production
ENV SERVER_PORT=8787

EXPOSE 8787

CMD ["sh", "-c", "npm run db:migrate && npm run start"]
