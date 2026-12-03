import fs from "node:fs";
import pg from "pg";
import { requiredEnv } from "./env.js";
import { tfnswTimestampAsIso } from "./tfnsw-timestamp.js";

const { Pool } = pg;
const port = Number(process.env.PGPORT || 6543);
const sslRootCert = process.env.PGSSLROOTCERT;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PGPORT must be an integer between 1 and 65535.");
}

const pool = new Pool({
  host: requiredEnv(process.env.PGHOST, "PGHOST"),
  port,
  database: process.env.PGDATABASE || "postgres",
  user: requiredEnv(process.env.PGUSER, "PGUSER"),
  password: requiredEnv(process.env.PGPASSWORD, "PGPASSWORD"),
  ssl: {
    rejectUnauthorized: true,
    ...(sslRootCert ? { ca: fs.readFileSync(sslRootCert, "utf8") } : {}),
  },
  max: 5,
  connectionTimeoutMillis: 10_000,
});
pool.on("error", (error) => {
  console.error("Unexpected PostgreSQL idle client error:", error.message);
});

function quoteIdentifier(identifier) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

async function insertRows(client, table, columns, rows, conflictColumns = []) {
  if (rows.length === 0) return;
  const values = [];
  const valueGroups = rows.map((row) => {
    const placeholders = columns.map((column) => {
      values.push(row[column] ?? null);
      return `$${values.length}`;
    });
    return `(${placeholders.join(", ")})`;
  });
  const columnList = columns.map(quoteIdentifier).join(", ");
  const conflictList = conflictColumns.map(quoteIdentifier).join(", ");
  const updates = columns
    .filter((column) => !conflictColumns.includes(column))
    .map((column) => `${quoteIdentifier(column)} = EXCLUDED.${quoteIdentifier(column)}`)
    .join(", ");
  const conflictAction = conflictColumns.length
    ? ` ON CONFLICT (${conflictList}) DO UPDATE SET ${updates}`
    : "";
  await client.query(
    `INSERT INTO public.${quoteIdentifier(table)} (${columnList}) VALUES ${valueGroups.join(", ")}${conflictAction}`,
    values,
  );
}

export async function readCarparks() {
  const { rows } = await pool.query(`
    SELECT id, facility_id, facility_name, suburb, address, total_spots, occupied, available
    FROM public.car_spots
    ORDER BY facility_name
  `);
  return rows.map((row) => {
    const percentFull = row.total_spots > 0 && row.occupied != null
      ? Math.min(Math.round((row.occupied / row.total_spots) * 100), 100)
      : null;
    return {
      id: String(row.facility_id),
      name: String(row.facility_name ?? "").replace(/^\s*park\s*(?:&|and)\s*ride\s*[-–—:|,;]?\s*/i, "").trim(),
      tfnswId: row.facility_id,
      suburb: row.suburb,
      address: row.address,
      spots: row.total_spots == null ? row.total_spots : Number(row.total_spots),
      occupied: row.occupied == null ? row.occupied : Number(row.occupied),
      available: row.available == null ? row.available : Math.max(Number(row.available), 0),
      percentFull,
    };
  });
}

export async function upsertCarparks(facilities) {
  await insertRows(pool, "car_spots", [
    "id",
    "facility_id",
    "facility_name",
    "suburb",
    "address",
    "total_spots",
    "occupied",
    "available",
    "message_date",
    "updated_at",
  ], facilities, ["id"]);
}

export async function readDepartures(station) {
  if (!station || typeof station.stopId !== "string" || !/^\d{1,10}$/.test(station.stopId)
    || typeof station.name !== "string" || !station.name.trim()) {
    throw new Error("Invalid train station.");
  }
  const { rows } = await pool.query(`
    SELECT "UpdatedAt"::text AS "UpdatedAt", "Line", "Destination", "Status", "Platform", "Station",
      "SpeechText", "ScheduledDateTime"::text AS "ScheduledDateTime",
      "EstimatedDateTime"::text AS "EstimatedDateTime", "StopID"
    FROM public.train_departures
    WHERE "Station" = $1 AND "StopID" = $2 AND "EstimatedDateTime" >= $3
    ORDER BY "ScheduledDateTime" ASC
  `, [station.name.slice(0, 120), station.stopId, new Date().toISOString()]);
  return rows.flatMap((row) => {
    const plannedDeparture = timestampAsUtcIso(row.ScheduledDateTime);
    const estimatedDeparture = timestampAsUtcIso(row.EstimatedDateTime);
    if (!row.StopID || !plannedDeparture || !estimatedDeparture
      || Date.parse(estimatedDeparture) < Date.now()) {
      return [];
    }
    return [{
      id: `${row.StopID}:${row.Line ?? ""}:${plannedDeparture}`,
      stop_id: String(row.StopID),
      stop_name: row.Station ?? "",
      service_number: row.Line ?? "",
      destination: row.Destination ?? "",
      platform: row.Platform,
      planned_departure: plannedDeparture,
      estimated_departure: estimatedDeparture,
      status: row.Status ?? "Status unavailable",
      updated_at: timestampAsUtcIso(row.UpdatedAt),
      speech_text: row.SpeechText,
    }];
  }).sort((first, second) => (
    Date.parse(first.estimated_departure) - Date.parse(second.estimated_departure)
  ));
}

export async function readFuelPrices() {
  const { rows } = await pool.query(`
    SELECT stationcode, stationname, address, brand, fueltype, price, lastupdated, updated_at
    FROM public.fuel_prices
    WHERE address ILIKE '%riverstone%' OR address ILIKE '%marsden park%'
    ORDER BY stationname ASC, fueltype ASC, stationcode ASC
  `);
  return rows.map((row) => ({
    ...row,
    price: row.price == null ? row.price : Number(row.price),
  }));
}

export async function upsertFuelPrices(fuelPrices) {
  await insertRows(pool, "fuel_prices", [
    "stationcode",
    "stationname",
    "address",
    "brand",
    "fueltype",
    "price",
    "lastupdated",
    "updated_at",
  ], fuelPrices, ["stationcode", "fueltype"]);
}

export async function syncDepartures(stopId, scannedAt, departures) {
  if (typeof stopId !== "string" || !/^\d{1,10}$/.test(stopId)) {
    throw new Error("Invalid train stop ID.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query('DELETE FROM public.train_departures WHERE "StopID" = $1', [stopId]);
    await insertRows(client, "train_departures", [
      "UpdatedAt",
      "Line",
      "Destination",
      "Status",
      "Platform",
      "Station",
      "SpeechText",
      "ScheduledDateTime",
      "EstimatedDateTime",
      "StopID",
    ], departures.map((departure) => ({ ...departure, UpdatedAt: scannedAt })));
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

function timestampAsUtcIso(value) {
  return tfnswTimestampAsIso(value);
}
