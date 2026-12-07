# Chat Backend

A chat API built with **Node.js + TypeScript**.

- **PostgreSQL** stores users, chats and chat members.
- **Firebase Firestore** stores messages, read receipts and last-seen.

Both databases run locally in **Docker**, so you do not need a Firebase account or any database installed.

---

## 1. What you need

| Tool | Check it is installed | Download |
|---|---|---|
| Node.js 20 or newer | `node -v` | nodejs.org |
| Docker Desktop (must be **open and running**) | `docker --version` | docker.com |

---

## 2. Run it (5 steps)

Open a terminal **inside this project folder** (the one containing `package.json`).

**Step 1. Install packages**
```
npm install
```

**Step 2. Create the settings file**

Windows PowerShell:
```
copy .env.example .env
```
Mac / Linux:
```
cp .env.example .env
```
You do not need to edit it.

**Step 3. Start the databases**
```
docker compose up -d
```
The first run downloads images and can take a few minutes. Check that both are running:
```
docker compose ps
```
You should see `postgres` and `firestore`.

**Step 4. Create the database tables**
```
npm run migrate
```
Expected: `applied 001_init.sql` (or `migrations up to date`).

**Step 5. Start the server**
```
npm run dev
```
Expected: `chat-backend listening on :3000`. **Leave this window open.**

---

## 3. Check that it works

Open a **second terminal** in the same folder.

**Quick check**

Windows PowerShell:
```
Invoke-RestMethod http://localhost:3000/health
```
Mac / Linux:
```
curl http://localhost:3000/health
```
Expected: `ok`.

**Test every API automatically**

Windows PowerShell:
```
powershell -ExecutionPolicy Bypass -File scripts/test-api.ps1
```
Mac / Linux / Git Bash (needs `jq`):
```
./scripts/demo.sh
```
The Windows script prints `PASS` or `FAIL` for each API. All lines should be green.

---

## 4. The APIs

| # | Endpoint | Body / query |
|---|---|---|
| 1 | `POST /chat/create` | `{ "userAId", "userBId" }` returns `chatId` |
| 2 | `POST /chat/:chatId/message/send` | `{ "senderId", "text" }` |
| 3 | `GET /chat/:chatId/messages?limit=50&userId=<id>` | returns messages, oldest to newest |
| 4 | `POST /chat/:chatId/message/:messageId/read` | `{ "userId" }` |
| 5 | `POST /chat/:chatId/lastseen` | `{ "userId", "messageId" }` |
| 6 | `GET /user/:userId/chats` | returns chats with member ids |

Helper endpoint (to create users to chat with): `POST /users` with `{ "name", "email" }`.

Bonus: `POST /chat/group`, `POST /chat/:chatId/members`, `DELETE /chat/:chatId/members/:userId?requesterId=`, `PATCH /chat/:chatId/message/:messageId`, `DELETE /chat/:chatId/message/:messageId?userId=`.

> `GET .../messages` needs `userId` so the server can check that the caller is a member of the chat.

---

## 5. Stop and clean up

Stop the server with `Ctrl+C`, then stop the databases:
```
docker compose down
```
To also wipe all data, use `docker compose down -v`.

---

## 6. Troubleshooting

| Problem | Fix |
|---|---|
| `docker` not recognised, or "cannot connect to the Docker daemon" | Open Docker Desktop and wait until it says it is running |
| `npm run migrate`: `ECONNREFUSED` | Postgres is still starting. Wait 10 seconds and run it again |
| Port 5432 already in use (you have a local Postgres) | In `docker-compose.yml` change `"5432:5432"` to `"5433:5432"`, and in `.env` use `localhost:5433` in `DATABASE_URL`. Then `docker compose down`, `docker compose up -d`, `npm run migrate` |
| Port 3000 already in use | Set `PORT=3001` in `.env` and use `3001` in the URLs |
| API returns `500` | Read the error in the `npm run dev` window. Usually the migration was not run (Step 4) |
| `Invoke-RestMethod ... Unable to connect` | The server is not running. Do Step 5 |

---

Run the automated unit tests with `npm test` (no Docker needed).
