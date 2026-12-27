# onthemap server

Accounts, map sync, shared links, and the website and offline packs as plain files. Node, Fastify, Better Auth and Postgres.

## Develop

```sh
cd server
npm install
npm run dev       # API on port 3000 with a temporary database that is lost on exit
npm test          # runs against a real, temporary Postgres
```

In another terminal, run `npm run dev` in the repository root. It passes `/api` on to the server.

## Install

You need a Linux machine with Docker, and a domain name that points to it. HTTPS is not optional: browsers only allow GPS, offline storage and the sign-in cookie on secure sites. Caddy gets the certificate by itself if ports 80 and 443 can be reached from the internet.

```sh
git clone https://github.com/uzodash/onthemap.git
cd onthemap/deploy
cp .env.example .env     # then fill it in
docker compose up --build --detach
```

To update, run `git pull` and the last command again. The database is updated on start.

**Offline packs:** build them on any computer with `npm run pack <region>`, then copy the contents of `public/packs/` to `deploy/packs/`. No restart is needed.

**Backups:** `docker compose exec db pg_dump -U onthemap onthemap > backup.sql`. Keep `.env` somewhere safe too.

**Android app for your server:** set `VITE_SERVER_URL=https://your.domain` when running `npm run android`. The app then downloads packs from the server instead of carrying them.

## How sync works

Each device keeps its own maps and works without the server. A sync sends everything the device has, plus what was deleted since the last sync, and gets the account's full state back. For each map, the latest change wins. Deleted maps leave a marker so other devices delete them too.

## Not there yet

- Password reset, which needs an email service
- An admin panel
