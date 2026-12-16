# RSVP App

A small self-hosted RSVP system: create events, email each invitee a unique link, and track Yes / No / Maybe responses. Built as a replacement for hosted invitation services.

## Features
- Admin UI (`/admin.html`) and guest RSVP page (`/rsvp/:token`), no login for guests
- Per-invitee unique tokens, groups (multi-group), vCard-friendly contact import via SQL
- Event create / edit / delete / cancel (with cancellation email)
- Rich-text event descriptions (sanitized server-side)
- Reminders to pending invitees, automatic day-before reminder for Yes/Maybe
- Daily digest email of RSVP counts
- Throttled background sending with a `send_log` table and progress polling

## Stack
Node.js 20, Express, MariaDB, nodemailer, node-cron, sanitize-html. Docker Compose included.

## Setup
1. `cp .env.example .env` and fill in every value (use long random strings for secrets).
2. Build the image: `docker build -t rsvp-app:latest .`
3. Start: `docker compose up -d`
4. Load the schema: `db/schema.sql` into the MariaDB database (phpMyAdmin is included on port 8081, or use the `mysql` CLI). Apply any `db/migration_*.sql` files if upgrading an older install.
5. Open `http://localhost:3000/admin.html` and enter your `ADMIN_TOKEN`.

If you deploy via Portainer, the stack YAML must reference each variable explicitly (`${VAR}`), and Portainer's env list is a snapshot of your `.env`.

## Environment variables
See `.env.example`. Notable ones: `APP_BASE_URL` (used in email links), `TZ` (cron schedules run in this zone), `DIGEST_HOUR`, `DIGEST_EMAIL`, `DAY_BEFORE_REMINDER_HOUR`.

## Security notes
- Admin auth is a single shared token (`x-admin-token`). Put the app behind HTTPS and ideally a VPN or IP allow-list; do not expose phpMyAdmin publicly.
- Never commit `.env` or contact lists.

## SMTP rate limits
Many providers cap bulk mail. Sending is throttled (see `lib/mailer.js`, `rateDelta`/`rateLimit`); tune these to your provider.

## License
MIT
