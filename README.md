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
- `DELETE /boards/:boardId`
- `GET /assets`
- `POST /assets`
- `DELETE /assets/:assetId`
- `POST /assets/optimize-prompt`
- `POST /assets/generate-image`
- `GET /articles`
- `GET /articles/:articleId`
- `PUT /articles/:articleId`
- `DELETE /articles/:articleId`
- `POST /articles/optimize-selection`
- `POST /articles/generate-content`

Board, asset, and article endpoints expect a Clerk Bearer token and store each user's data in PostgreSQL through Drizzle ORM. Board and article list responses include reference metadata so the UI can block circular board/article embeds.

Image generation and prompt optimization use OpenRouter from the server. Set `OPENROUTER_API_KEY` in `.env`; `OPENROUTER_IMAGE_MODEL` defaults to `google/gemini-2.5-flash-image`, and `OPENROUTER_TEXT_MODEL` defaults to `google/gemini-2.5-flash`. `OPENROUTER_IMAGE_MODALITIES` defaults to `image`; use `image,text` only for models that support both output modalities.
