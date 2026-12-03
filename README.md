# TMark NSW Transport

The application is split into three independently deployable parts:

1. **Workflows** (`backend/workflow/`) — read live parking occupancy and train departures from TfNSW, and NSW fuel prices from FuelCheck; they transform the data and upsert it to the Supabase PostgreSQL database on their configured schedules.
2. **API** (`backend/api/`) — reads the saved data from PostgreSQL and exposes JSON endpoints.
3. **Frontend** — a static React site that calls the REST API. It can be hosted on any static hosting provider.

The data path is **TfNSW/FuelCheck → workflows → Supabase PostgreSQL → API → frontend**. The workflows do not serve API requests or web files; the API does not run sync processes; and the frontend contains no database or upstream API credentials. Shared backend configuration and database helpers live in `backend/shared/`.

Requires Node.js 18 or newer.

## Local setup

1. Create or open the Supabase project with the PostgreSQL connection details configured in `backend/.env`. If Node.js does not trust the database certificate, download the root certificate from Supabase **Database Settings → SSL Configuration** and set `PGSSLROOTCERT` to its local file path. The backend verifies the certificate; do not disable TLS verification.
2. Ensure the project has a `public.car_spots` table with the columns `id`, `facility_id`, `facility_name`, `suburb`, `address`, `total_spots`, `occupied`, `available`, `message_date`, and `updated_at`; `id` must be unique.
3. Create a Transport for NSW API key at https://opendata.transport.nsw.gov.au and configure NSW FuelCheck API credentials.
4. Copy [`backend/.env.example`](./backend/.env.example) to `backend/.env` and set `TFNSW_API_KEY`, `FUELCHECK_API_KEY`, `FUELCHECK_API_SECRET`, and `PGPASSWORD`. The local file can configure backend processes; in production configure each service's variables separately.
5. Ensure `public.fuel_prices` exists with the columns `id`, `stationcode`, `stationname`, `address`, `brand`, `fueltype`, `price`, `lastupdated`, and `updated_at`, plus a unique index on `(stationcode, fueltype)`.
6. Create `public.train_departures` with the supplied column types and lengths, and create the index `idx_train_departures_station_time` on `("Station", "ScheduledDateTime")`. The worker refreshes all rows for a stop atomically; the API reads by station and stop ID ordered by scheduled departure time.
7. Install the frontend and backend dependencies:

   ```sh
   npm install
   ```
8. Build the frontend bundle for local development:

   ```sh
   npm run build:dev --workspace=frontend
   ```

Run each service in a separate terminal:

```sh
npm run dev:carpark-worker
npm run dev:api
npm run dev:frontend
```

The API listens on `http://localhost:4000`; the static frontend serves the built files on `http://localhost:9000`. The frontend development command builds once before serving, so rebuild with `npm run build:dev --workspace=frontend` after frontend changes. The workflow performs an initial sync on startup and then follows the schedule in [`backend/workflow/adaptive-delay.json`](./backend/workflow/adaptive-delay.json).

## Production build and deployment

Build the static frontend with the public URL of the deployed REST API. Production builds fail if `API_BASE_URL` is unset, preventing a bundle from silently targeting localhost:

```powershell
$env:API_BASE_URL = "https://api.example.com"
npm run build
```

Deploy `frontend/dist` to a static hosting provider. `API_BASE_URL` is embedded in the frontend bundle at build time and must be an API origin, without a trailing slash. If the frontend is served with `frontend/serve.js`, set the same `API_BASE_URL` in the serving process so its Content Security Policy allows the API origin. If the frontend and API are on the same origin behind a reverse proxy, it can be set to an empty string so requests use `/api`.

When serving the frontend with `frontend/serve.js`, same-origin `/api` requests are proxied to `http://127.0.0.1:4000` by default. Set `API_PROXY_TARGET` to the API service's reachable HTTP(S) origin if it runs on another host or port. The API service must be running; verify the proxy with `/api/health`, which should return `{"ok":true,"service":"api"}`.

Deploy the backend services as separate Node.js processes using the repository root:

```sh
npm run start:api
npm run start:carpark-worker
```

Configure these environment variables on the **API** service:

- `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, and `PGPASSWORD`
- `PGSSLROOTCERT` (optional; path to the Supabase root certificate if needed for TLS verification)
- `API_PORT` (optional; defaults to `4000`; `PORT` is also accepted)
- `CORS_ORIGIN` — comma-separated allowed frontend origins, for example `https://dashboard.example.com`; `*` allows any origin

Configure these on the **car-park worker** service:

- `TFNSW_API_KEY`
- `TFNSW_BASE_URL` (optional; defaults to the TfNSW API URL)
- `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, and `PGPASSWORD`
- `PGSSLROOTCERT` (optional; path to the Supabase root certificate if needed for TLS verification)

Keep database credentials server-side; never add them to frontend build variables. Run exactly one car-park worker instance to avoid duplicate TfNSW polling. Use the platform's process manager to restart it if it exits.

Deploy one **fuel price worker** process with `npm run start:fuel-worker`. Configure `FUELCHECK_API_KEY`, `FUELCHECK_API_SECRET`, `FUELCHECK_BASE_URL` (optional; defaults to `https://api.onegov.nsw.gov.au`), and the PostgreSQL credentials. It fetches a fresh access token per run and refreshes Riverstone and Marsden Park station prices on startup and every four hours. Run exactly one instance.

### PM2 train worker

Run exactly one train worker instance:

```sh
pm2 stop tmark-train-worker 2>/dev/null || true
pm2 delete tmark-train-worker 2>/dev/null || true
pm2 start ecosystem.config.cjs --only tmark-train-worker --update-env
pm2 save
pm2 status
```

Do not run `pm2 start npm --name tmark-train-worker` repeatedly. That command can create duplicate worker processes.

## REST endpoints

- `GET /api/carparks` — current car park rows and `fetchedAt` timestamp.
- `GET /api/fuel-prices` — Riverstone and Marsden Park fuel prices from Supabase, returned as `fuelPrices` with `fetchedAt`.
- `GET /api/health` — API process health.

The API allows browser access only from the origins configured by `CORS_ORIGIN`. Its local default is `http://localhost:9000,http://127.0.0.1:9000`.

## Workflow behavior

- On startup, the workflow requests TfNSW facilities `24`, `26`, `27`, `28`, `29`, `30`, and `31`. It prefers the consolidated full-list endpoint and falls back to spaced individual requests if needed.
- The default Sydney-time schedule is every 25 seconds from 5–10 am and 2–6 pm, every 40 seconds from 10 am–2 pm, every 2 minutes from 6–8 pm, and every 3 minutes otherwise. Schedule windows must be ordered, contiguous, and cover all 24 hours.
- TfNSW `429` responses use exponential backoff from five minutes up to six hours, honoring `Retry-After` when supplied. Monitor workflow logs for sync attempts and failures.
- The REST API reads PostgreSQL directly; the frontend refreshes the API data automatically.

The PostgreSQL credentials are used only by the backend. Do not commit `backend/.env`.
