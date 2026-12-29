# onthemap server

Accounts, map sync, shared links, and the website and offline packs as plain files. Node, Fastify, Better Auth and Postgres.

## Develop

```sh
cd server
npm install
npm run dev       # API on port 3000 with a temporary database that is lost on exit
                  # emails, such as password resets, are shown here instead of sent
npm test          # runs against a real, temporary Postgres
```

In another terminal, run `npm run dev` in the repository root. It passes `/api` on to the server.

## Install

You need a Linux machine with Docker, and a domain name. HTTPS is not optional: browsers only allow GPS, offline storage and the sign-in cookie on secure sites. There are two ways to get it, set by `COMPOSE_PROFILES` in `.env`:

- **`caddy`**: point the domain at the machine and open ports 80 and 443. Caddy gets the certificate by itself.
- **`tunnel`**: a Cloudflare Tunnel, with no open ports. In the Cloudflare dashboard, create a tunnel, copy its token to `TUNNEL_TOKEN`, and add a public hostname with the service `http://app:3000`. Don't put a Cloudflare Access login in front of it, because the Android app can't get past one.

```sh
git clone https://github.com/uzodash/onthemap.git
cd onthemap/deploy
cp .env.example .env     # then fill it in
docker compose up --build --detach
```

To update, run `git pull` and the last command again. The database is updated on start.

**First admin:** create your account on the site, then run this with its email address. After that you can manage everything on the site's admin page.

```sh
docker compose exec app node src/make-admin.ts you@example.org
```

**Password reset by email (optional):** create an account at [resend.com](https://resend.com), verify a domain there, and make an API key that may only send. Put it in `RESEND_API_KEY`, and an address on that domain in `MAIL_FROM`, then run `docker compose up --detach`. Without these, the site doesn't offer a reset, and an admin can give someone a new password instead. If emails don't arrive, look in `docker compose logs app`.

**Offline packs:** build them on any computer with `npm run pack <region>`, then copy the contents of `public/packs/` to `deploy/packs/`. No restart is needed.

**Areas people choose themselves:** signed-in people can pick an area on the map, and the server prepares it from the same free sources. It builds one area at a time, each at most about 250 MB, and five a day per account. Downloads stay on the server for 7 days, or less once all areas together pass 10 GB. Phones keep their copy. If an area fails, look in `docker compose logs app`. To build outside Docker, install the [pmtiles CLI](https://github.com/protomaps/go-pmtiles/releases) or set `PMTILES`, and set `AREAS_DIR` to a folder.

**Following paths when drawing (optional):** [BRouter](https://github.com/abrensch/brouter) finds the way along OpenStreetMap's paths. It needs data in squares of 5 by 5 degrees, named after their south-west corner. These two cover Bulgaria, about 105 MB:

```sh
./get-paths.sh E20_N40 E25_N40
```

Then add `,paths` to `COMPOSE_PROFILES`, set `BROUTER_URL=http://brouter:17777` and run `docker compose up --detach`. To pick up newer paths, run the script again and then `docker compose restart brouter`. Where there is no data, routes are drawn straight.

**Backups:** `docker compose exec db pg_dump -U onthemap onthemap > backup.sql`. Keep `.env` somewhere safe too.

**Android app for your server:** set `VITE_SERVER_URL=https://your.domain` when running `npm run android`. The app then downloads packs from the server instead of carrying them.

## Map sources

The usual base maps and layers are built into the app, so it works without a server. The server only stores what admins changed: sources they added, edited or switched off. Apps fetch that from `/api/catalog` and remember it for when they are offline.

## How sync works

Each device keeps its own maps and works without the server. A sync sends everything the device has, plus what was deleted since the last sync, and gets the account's full state back. For each map, the latest change wins. Deleted maps leave a marker so other devices delete them too.

Imported routes can be large and never change, so devices only compare lists and transfer what is missing. Deleted routes leave a marker too. A route can be up to 10 MB, and an account can hold 500 routes or 100 MB.

A route can also be sent to a [watch](../watch/README.md). The server then prepares a map around it, like an offline area. An account can do that for 20 different routes a day.
