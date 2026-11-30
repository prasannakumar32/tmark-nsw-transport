function lastUpdatedAsUtcTimestamp(value) {
  const rawValue = String(value).trim();
  const dayFirstDate = rawValue.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/,
  );
  let date;

  if (dayFirstDate) {
    const [, dayText, monthText, yearText, hourText = "0", minuteText = "0", secondText = "0"] = dayFirstDate;
    const day = Number(dayText);
    const month = Number(monthText);
    const year = Number(yearText);
    const hour = Number(hourText);
    const minute = Number(minuteText);
    const second = Number(secondText);
    date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1
      || date.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) {
      throw new Error("FuelCheck returned an invalid day-first lastupdated date.");
    }
  } else {
    date = new Date(rawValue);
    if (Number.isNaN(date.getTime())) {
      throw new Error("FuelCheck returned an invalid lastupdated timestamp.");
    }
  }

  return date.toISOString().slice(0, 19).replace("T", " ");
}

function isTargetFuelStation(address) {
  const normalizedAddress = String(address ?? "").toLowerCase();
  return normalizedAddress.includes("riverstone") || normalizedAddress.includes("marsden park");
}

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
    const address = station.address == null ? null : String(station.address);
    if (!isTargetFuelStation(address)) continue;
    stations.set(stationcode, {
      stationcode,
      stationname: originalName.toLowerCase() === "independent riverstone"
        ? "Riverstone Petroleum"
        : originalName,
      address,
      brand: station.brand == null ? null : String(station.brand),
    });
  }

  const rows = new Map();
  for (const price of payload.prices) {
    const stationcode = String(price?.stationcode ?? "").trim();
    const station = stations.get(stationcode);
    if (!station || price?.fueltype == null || price.price == null) continue;
    const fueltype = String(price.fueltype).trim();
    if (!fueltype || (typeof price.price === "string" && !price.price.trim())) continue;
    const numericPrice = Number(price.price);
    if (!Number.isFinite(numericPrice) || numericPrice < 0) continue;
    const lastupdated = price.lastupdated == null || String(price.lastupdated).trim() === ""
      ? null
      : lastUpdatedAsUtcTimestamp(price.lastupdated);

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
