import { randomUUID } from "node:crypto";
import { requiredEnv, supabaseKey, supabaseUrl } from "../shared/env.js";
import { fuelPriceRows } from "../shared/fuelcheck.js";
import { requestJson, upsertFuelPrices } from "../shared/supabase.js";

const {
  FUELCHECK_API_KEY,
  FUELCHECK_API_SECRET,
  FUELCHECK_BASE_URL = "https://api.onegov.nsw.gov.au",
} = process.env;

const syncIntervalMilliseconds = 4 * 60 * 60 * 1000;
const maximumAttempts = 3;

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function requestWithRetry(request, serviceName) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await request();
    } catch (error) {
      if (attempt >= maximumAttempts || (error.status && error.status < 500 && error.status !== 429)) {
        throw error;
      }
      const backoff = error.retryAfterMilliseconds ?? 1000 * (2 ** (attempt - 1));
      console.warn(`[Fuel worker] ${serviceName} request failed; retrying in ${backoff} ms (attempt ${attempt + 1}/${maximumAttempts}):`, error.message);
      await wait(backoff);
    }
  }
}

function fuelCheckUrl(endpoint) {
  return new URL(endpoint, `${FUELCHECK_BASE_URL.replace(/\/+$/, "")}/`);
}

async function getAccessToken() {
  const apiKey = requiredEnv(FUELCHECK_API_KEY, "FUELCHECK_API_KEY");
  const apiSecret = requiredEnv(FUELCHECK_API_SECRET, "FUELCHECK_API_SECRET");
  const url = fuelCheckUrl("oauth/client_credential/accesstoken");
  url.searchParams.set("grant_type", "client_credentials");
  const payload = await requestWithRetry(() => requestJson(url, {
    headers: {
      Authorization: `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString("base64")}`,
      Accept: "application/json",
    },
  }, "NSW FuelCheck token"), "access token");
  if (typeof payload?.access_token !== "string" || !payload.access_token) {
    throw new Error("NSW FuelCheck returned no access token.");
  }
  return payload.access_token;
}

async function getFuelPrices(accessToken) {
  const url = fuelCheckUrl("FuelPriceCheck/v1/fuel/prices");
  return requestWithRetry(() => requestJson(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      apikey: requiredEnv(FUELCHECK_API_KEY, "FUELCHECK_API_KEY"),
      transactionid: randomUUID(),
      requesttimestamp: new Date().toISOString(),
      Accept: "application/json",
    },
  }, "NSW FuelCheck prices"), "fuel prices");
}

async function syncFuelPrices() {
  const startedAt = new Date().toISOString();
  console.info(`[Fuel worker] Starting refresh at ${startedAt}.`);
  const accessToken = await getAccessToken();
  const payload = await getFuelPrices(accessToken);
  const rows = fuelPriceRows(payload);
  if (rows.length === 0) {
    throw new Error("NSW FuelCheck returned no valid station fuel prices to sync.");
  }

  const batchSize = 500;
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const batch = rows.slice(offset, offset + batchSize);
    await requestWithRetry(
      () => upsertFuelPrices(batch),
      `Supabase batch ${Math.floor(offset / batchSize) + 1}`,
    );
  }
  console.info(`[Fuel worker] Upserted ${rows.length} station fuel prices to Supabase.`);
}

async function runScheduledSync() {
  try {
    await syncFuelPrices();
  } catch (error) {
    console.error("[Fuel worker] Refresh failed:", error.message);
  } finally {
    console.info(`[Fuel worker] Next refresh in ${syncIntervalMilliseconds / 60_000} minutes.`);
    setTimeout(runScheduledSync, syncIntervalMilliseconds);
  }
}

requiredEnv(FUELCHECK_API_KEY, "FUELCHECK_API_KEY");
requiredEnv(FUELCHECK_API_SECRET, "FUELCHECK_API_SECRET");
requiredEnv(supabaseKey, "SUPABASE_SECRET_KEY");
requiredEnv(supabaseUrl, "SUPABASE_URL");
console.info("[Fuel worker] NSW FuelCheck refresh worker started.");
void runScheduledSync();
