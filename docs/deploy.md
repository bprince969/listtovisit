# Putting ListToVisit on https://listtovisit.saasium.in

One address serves everything. The web app (port 3000) is the only part visitors reach; it passes
property pages, forms and callbacks on to the API (port 4000). See `apps/web/next.config.mjs`.

## What the server needs

- Node.js 20 or newer, with three programs that stay running: web, API, workers
- MySQL 8.0.13 or newer, or MariaDB 10.6 or newer
- Redis 6.2 or newer (the queue for calls, WhatsApp messages and videos)
- `ffmpeg`, for making videos
- Uploads up to 110 MB allowed by the web server in front of the app

A VPS can do all of this. Many shared cPanel plans can't; check each point with the host first.

## Settings that differ from local

```
HOST=127.0.0.1
DATABASE_URL=mysql://USER:PASSWORD@localhost:3306/DATABASE
REDIS_URL=redis://localhost:6379
PUBLIC_BASE_URL=https://listtovisit.saasium.in
WEB_PUBLIC_BASE_URL=https://listtovisit.saasium.in
SMTP_HOST=            # the mail server of a real mailbox
SMTP_PORT=465
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM=
```

No slash at the end of the addresses. Without SMTP, nobody can sign in: links are only shown on
screen on localhost. Make new values for `ADMIN_API_KEY`, `TOKEN_ENCRYPTION_KEY`,
`SARVAM_TOOL_TOKEN` and the other secrets if starting with an empty database. If you copy an
existing database, keep its `TOKEN_ENCRYPTION_KEY`, or saved account connections can't be read.

## Database

Create an empty database, and a user with all privileges on that database only. In cPanel this is
"MySQL Databases", and both names get your account name in front, like `account_listtovisit`.

- In `DATABASE_URL`, write special characters in the password as codes: `@` is `%40`, `#` is `%23`,
  `/` is `%2F`, `:` is `%3A`.
- Set `max_allowed_packet = 256M` in the MySQL settings while `DEMO_MODE=true`, because uploaded
  files are then kept in the database. `npm run db:migrate` warns if it is too low.
- If MySQL runs on a different server, add `?ssl={"rejectUnauthorized":true}` to the address.

`npm run db:migrate` creates the tables. Start empty: the local database is full of test agencies.
To bring over an old PostgreSQL database instead, stop the app, then run
`POSTGRES_URL=postgres://... npm run copy:from-postgres`.

## Start

```
npm ci
npm run db:migrate
npm run build
npm start
```

Use a process manager (systemd or pm2) to keep `npm start` running after a crash or restart. Point
the web server for the subdomain at `http://127.0.0.1:3000`, passing `Host`, `X-Forwarded-For` and
`X-Forwarded-Proto`. Then open https://listtovisit.saasium.in/healthz.

## Change the address in other dashboards

Do this once `/healthz` works, not before.

| Where | New address |
|---|---|
| Sarvam: on-start and on-end hooks | `/sarvam/on-start`, `/sarvam/on-end` |
| Sarvam: webhook, if set | `/sarvam/webhook` |
| Sarvam: each tool | `/sarvam/tools/...` (same ending as today) |
| Meta app: WhatsApp webhook | `/webhooks/whatsapp` |
| Meta app: Page / Lead Ads webhook | `/webhooks/meta` |
| Meta app: Valid OAuth Redirect URI | `/meta/oauth/callback` |
| Meta app: App Domains | `listtovisit.saasium.in` |
| Razorpay webhook | `/webhooks/razorpay` |

WhatsApp templates that were already approved keep the old address in their button. They need to be
edited or submitted again. Then stop ngrok.
