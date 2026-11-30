export function fuelPriceRows(payload, updatedAt = new Date().toISOString()) {
  if (!payload || !Array.isArray(payload.stations) || !Array.isArray(payload.prices)) {
    throw new Error("FuelCheck returned an invalid response; expected stations and prices arrays.");
  }

  const stations = new Map();
  for (const station of payload.stations) {
    if (station?.code == null) continue;
    const stationcode = String(station.code).trim();
    if (!stationcode) continue;
    const originalName = String(station.name ?? "").trim();
    if (!originalName) continue;
    stations.set(stationcode, {
      stationcode,
      stationname: originalName === "Independent Riverstone"
        ? "Riverstone Petroleum"
        : originalName,
      address: station.address == null ? null : String(station.address),
      brand: station.brand == null ? null : String(station.brand),
    });
  }

  const rows = new Map();
  for (const price of payload.prices) {
    const stationcode = String(price?.stationcode ?? "").trim();
    const station = stations.get(stationcode);
    if (!station || price?.fueltype == null || price.price == null) continue;
    const fueltype = String(price.fueltype).trim();
    const numericPrice = Number(price.price);
    const lastupdated = price.lastupdated == null ? null : new Date(price.lastupdated).toISOString();
    if (!fueltype || !Number.isFinite(numericPrice) || numericPrice < 0) continue;

    rows.set(`${stationcode}\u0000${fueltype}`, {
      ...station,
      fueltype,
      price: numericPrice,
      lastupdated,
      updated_at: updatedAt,
    });
  }
  return [...rows.values()];
}
