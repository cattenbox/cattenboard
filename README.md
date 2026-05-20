# Infinite Whiteboard

## Local Database

Start PostgreSQL with Docker:

```bash
docker compose up -d postgres
```

Create a local `.env` from `.env.example`, then run migrations:

```bash
cp .env.example .env
npm run db:migrate
```

Run the API and frontend in separate terminals:

```bash
npm run server
npm run dev
```

The Hono API listens on `http://localhost:8787` and exposes:

- `GET /health`
- `GET /boards`
- `GET /boards/:boardId`
- `PUT /boards/:boardId`

Board endpoints expect a Clerk Bearer token and store each user's boards in PostgreSQL through Drizzle ORM.
