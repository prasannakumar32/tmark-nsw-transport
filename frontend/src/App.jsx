import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

const suburbSelectionStorageKey = "tmark-nsw-transport:selected-suburbs";
const trainStationStorageKey = "tmark-nsw-transport:selected-train-station";
const fuelAreaSelectionStorageKey = "tmark-nsw-transport:selected-fuel-area";
const fuelTypeSelectionStorageKey = "tmark-nsw-transport:selected-fuel-type";
const fuelAreas = [
  { id: "all", name: "All locations" },
  { id: "riverstone", name: "Riverstone" },
  { id: "marsden-park", name: "Marsden Park" },
];

async function readApiResponse(response) {
  const responseText = await response.text();
  let payload;
  try {
    payload = responseText ? JSON.parse(responseText) : null;
  } catch {
    if (responseText.trimStart().startsWith("<")) {
      throw new Error(
        "The API returned an HTML page instead of JSON. Check that API_BASE_URL points to the REST API and that /api routes reach the API service.",
      );
    }
    throw new Error("The API returned an invalid JSON response.");
  }

  if (!response.ok) {
    throw new Error(payload?.error || `Request failed (${response.status})`);
  }
  return payload;
}

function readStoredTrainStation() {
  try {
    return { stopId: window.localStorage.getItem(trainStationStorageKey), error: "" };
  } catch (storageError) {
    console.error("Unable to restore the saved train station:", storageError);
    return {
      stopId: null,
      error: "Unable to restore the saved train station from this browser.",
    };
  }
}

function readStoredFuelArea() {
  try {
    const area = window.localStorage.getItem(fuelAreaSelectionStorageKey);
    return {
      area: fuelAreas.some(({ id }) => id === area) ? area : "all",
      error: "",
    };
  } catch (storageError) {
    console.error("Unable to restore the saved fuel location:", storageError);
    return {
      area: "all",
      error: "Unable to restore the saved fuel location from this browser.",
    };
  }
}

function readStoredFuelType() {
  try {
    return { fuelType: window.localStorage.getItem(fuelTypeSelectionStorageKey) ?? "", error: "" };
  } catch (storageError) {
    console.error("Unable to restore the saved fuel type:", storageError);
    return {
      fuelType: "",
      error: "Unable to restore the saved fuel type from this browser.",
    };
  }
}

function readStoredSuburbSelection() {
  try {
    const storedSelection = window.localStorage.getItem(suburbSelectionStorageKey);
    if (storedSelection === null) return { selectedSuburbs: null, error: "" };

    const selectedSuburbs = JSON.parse(storedSelection);
    if (selectedSuburbs === null
      || (Array.isArray(selectedSuburbs) && selectedSuburbs.every((suburb) => typeof suburb === "string"))) {
      return { selectedSuburbs, error: "" };
    }

    return {
      selectedSuburbs: null,
      error: "The saved suburb selection is invalid. Choose your suburbs again.",
    };
  } catch (storageError) {
    console.error("Unable to restore the saved suburb selection:", storageError);
    return {
      selectedSuburbs: null,
      error: "Unable to restore the saved suburb selection from this browser.",
    };
  }
}

function formatFetchTime(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
    timeZone: "Australia/Sydney",
  }).format(date);
}

function CarParkRow({ park }) {
  const suburb = park.suburb?.trim();
  const totalSpots = Number(park.spots);
  const availableSpots = Number(park.available);
  const hasCapacity = park.spots != null && Number.isFinite(totalSpots) && totalSpots > 0;
  const hasAvailability = hasCapacity && park.available != null && Number.isFinite(availableSpots);
  const freeSpots = hasAvailability ? Math.min(Math.max(availableSpots, 0), totalSpots) : 0;
  const occupiedValue = Number(park.occupied);
  const occupiedSpots = hasCapacity
    ? park.occupied != null && Number.isFinite(occupiedValue)
      ? Math.min(Math.max(occupiedValue, 0), totalSpots)
      : hasAvailability ? totalSpots - freeSpots : null
    : null;
  const freePercent = hasCapacity ? (freeSpots / totalSpots) * 100 : 0;
  const availabilityStatus = !hasAvailability
    ? "unknown"
    : freePercent > 40 ? "good" : freePercent < 20 ? "critical" : "low";

  return (
    <tr className={`availability-${availabilityStatus}`}>
      <td>
        <span className="name">{suburb || "-"}</span>
        {park.address && <span className="muted location">{park.address}</span>}
      </td>
      <td className="num">{hasCapacity ? totalSpots.toLocaleString() : "-"}</td>
      <td className="num">{occupiedSpots == null ? "-" : occupiedSpots.toLocaleString()}</td>
      <td className="num available-value">
        {hasAvailability ? freeSpots.toLocaleString() : "-"}
      </td>
      <td className="availability-cell">
        {hasAvailability ? (
          <div
            className="availability-bar"
            role="img"
            aria-label={`${freeSpots.toLocaleString()} of ${totalSpots.toLocaleString()} spots available`}
          >
            <span className="availability-free" style={{ width: `${freePercent}%` }} />
            <span className="availability-occupied" style={{ width: `${100 - freePercent}%` }} />
          </div>
        ) : <div className="availability-bar availability-unknown" aria-hidden="true" />}
        <span className="availability-percent">
          {hasAvailability ? `${Math.round(freePercent)}%` : "-"}
        </span>
      </td>
    </tr>
  );
}

function handleNavigation(event, path, onNavigate) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  onNavigate(path);
}

function DashboardHeader({ activePage, onNavigate }) {
  const subtitle = activePage === "car-park"
    ? "Live car park availability to help you plan your journey."
    : activePage === "train"
      ? "Live departures, platform information, and service updates."
      : "Compare fuel prices in Riverstone and Marsden Park.";

  return (
    <header className="head">
      <div className="page-heading">
        <h1>Commuter Dashboard</h1>
        <p className="sub">{subtitle}</p>
      </div>
      <nav className="dashboard-nav" aria-label="Commuter services">
        <a
          className={`dashboard-nav-item${activePage === "car-park" ? " is-active" : ""}`}
          href="/"
          aria-current={activePage === "car-park" ? "page" : undefined}
          onClick={(event) => handleNavigation(event, "/", onNavigate)}
        >
          <i className="fa-solid fa-square-parking" aria-hidden="true" />
          <span>Car Park</span>
        </a>
        <a
          className={`dashboard-nav-item${activePage === "train" ? " is-active" : ""}`}
          href="/train"
          aria-current={activePage === "train" ? "page" : undefined}
          onClick={(event) => handleNavigation(event, "/train", onNavigate)}
        >
          <i className="fa-solid fa-train" aria-hidden="true" />
          <span>Train</span>
        </a>
        <a
          className={`dashboard-nav-item${activePage === "fuel-price" ? " is-active" : ""}`}
          href="/fuel-price"
          aria-current={activePage === "fuel-price" ? "page" : undefined}
          onClick={(event) => handleNavigation(event, "/fuel-price", onNavigate)}
        >
          <i className="fa-solid fa-gas-pump" aria-hidden="true" />
          <span>Fuel Price</span>
        </a>
      </nav>
    </header>
  );
}

function formatFuelPrice(value) {
  if (value == null || value === "") return "—";
  const price = Number(value);
  if (!Number.isFinite(price)) return "—";
  return `${price.toLocaleString("en-AU", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}¢/L`;
}

function formatFuelTimestamp(value) {
  if (!value) return "—";
  const normalizedValue = typeof value === "string"
    && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(value)
    && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)
    ? `${value.replace(" ", "T")}Z`
    : value;
  const date = new Date(normalizedValue);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-AU", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Australia/Sydney",
  }).format(date);
}

function PageFooter() {
  const [isDisclaimerOpen, setIsDisclaimerOpen] = useState(false);
  const disclaimerTriggerRef = useRef(null);

  useEffect(() => {
    if (!isDisclaimerOpen) return undefined;

    function handleDismiss(event) {
      if (event.type === "keydown" && event.key === "Escape") {
        setIsDisclaimerOpen(false);
        disclaimerTriggerRef.current?.focus();
      } else if (
        event.type === "pointerdown"
        && !disclaimerTriggerRef.current?.contains(event.target)
      ) {
        setIsDisclaimerOpen(false);
      }
    }

    document.addEventListener("keydown", handleDismiss);
    document.addEventListener("pointerdown", handleDismiss);
    return () => {
      document.removeEventListener("keydown", handleDismiss);
      document.removeEventListener("pointerdown", handleDismiss);
    };
  }, [isDisclaimerOpen]);

  return (
    <footer className="page-footer">
      <div className="footer-bar">
        <span>
          Send suggestions to{" "}
          <a
            href="mailto:info@tmarkapps.com?subject=Carpark%20spots%20and%20fuel%20info"
            aria-label="Send suggestions by email to info@tmarkapps.com"
          >
            info@tmarkapps.com
          </a>
        </span>
        <span className="footer-divider" aria-hidden="true">|</span>
        <span>
          By{" "}
          <a className="footer-company-link" href="https://tmarkapps.com/">
            <strong>TMARK Techs</strong>
          </a>
        </span>
        <span className="footer-divider" aria-hidden="true">|</span>
        <button
          ref={disclaimerTriggerRef}
          className="footer-disclaimer-link"
          aria-describedby="footer-disclaimer-tooltip"
          aria-expanded={isDisclaimerOpen}
          onClick={() => setIsDisclaimerOpen((isOpen) => !isOpen)}
        >
          <span className="footer-info-badge" aria-hidden="true">i</span>
          Disclaimer
          <span className="footer-tooltip" id="footer-disclaimer-tooltip" role="tooltip">
            Data is sourced from TfNSW Open Data and NSW FuelCheck and may not always be accurate
            due to processing delays or time-sensitive information.
          </span>
        </button>
      </div>
    </footer>
  );
}

function FuelFilterDropdown({ label, icon, selectedValue, options, onApply }) {
  const [isOpen, setIsOpen] = useState(false);
  const [draftValue, setDraftValue] = useState(selectedValue);
  const triggerRef = useRef(null);
  const selectedOptionRef = useRef(null);
  const dropdownId = useId();
  const headingId = useId();
  const radioGroupName = useId();
  const selectedOption = options.find(({ value }) => value === selectedValue) ?? options[0];

  useEffect(() => {
    if (!isOpen) return undefined;

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setIsOpen(false);
        return;
      }

      if (event.key !== "Tab") return;
      const focusableItems = document
        .getElementById(dropdownId)
        ?.querySelectorAll("button:not(:disabled), input:not(:disabled)");
      const firstItem = focusableItems?.[0];
      const lastItem = focusableItems?.[focusableItems.length - 1];
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem?.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem?.focus();
      }
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    selectedOptionRef.current?.focus();
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      triggerRef.current?.focus();
    };
  }, [dropdownId, isOpen]);

  return (
    <>
      <button
        ref={triggerRef}
        className="suburb-trigger fuel-filter-trigger"
        type="button"
        aria-label={`${label}: ${selectedOption?.label ?? "No options available"}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={dropdownId}
        onClick={() => {
          setDraftValue(selectedValue);
          setIsOpen(true);
        }}
      >
        <i className={`suburb-icon fa-solid ${icon}`} aria-hidden="true" />
        <span className="suburb-count">{selectedOption?.label ?? "Unavailable"}</span>
        <span className={`suburb-chevron${isOpen ? " is-open" : ""}`} aria-hidden="true">⌄</span>
      </button>
      {isOpen && createPortal(
        <div
          className="suburb-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) setIsOpen(false);
          }}
        >
          <section
            className="suburb-menu fuel-filter-menu"
            id={dropdownId}
            role="dialog"
            aria-modal="true"
            aria-labelledby={headingId}
          >
            <div className="suburb-menu-heading">
              <div>
                <span className="suburb-dialog-eyebrow">FUEL PRICE FILTER</span>
                <h2 id={headingId}>Select {label.toLowerCase()}</h2>
                <p>Choose one option to filter fuel prices.</p>
              </div>
              <button
                className="suburb-close"
                type="button"
                aria-label={`Close ${label.toLowerCase()} selection`}
                onClick={() => setIsOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="suburb-options fuel-filter-options" role="radiogroup" aria-label={label}>
              {options.map((option, index) => (
                <label className="suburb-option" key={option.value}>
                  <input
                    ref={index === 0 || option.value === draftValue ? selectedOptionRef : undefined}
                    type="radio"
                    name={radioGroupName}
                    value={option.value}
                    checked={draftValue === option.value}
                    onChange={() => setDraftValue(option.value)}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
            <div className="suburb-menu-footer">
              <button
                className="suburb-cancel"
                type="button"
                onClick={() => setIsOpen(false)}
              >
                Cancel
              </button>
              <button
                className="suburb-save"
                type="button"
                onClick={() => {
                  onApply(draftValue);
                  setIsOpen(false);
                }}
              >
                Apply
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}

function FuelPricePage({ onNavigate }) {
  const [initialAreaSelection] = useState(readStoredFuelArea);
  const [initialFuelTypeSelection] = useState(readStoredFuelType);
  const [fuelPrices, setFuelPrices] = useState([]);
  const [selectedArea, setSelectedArea] = useState(initialAreaSelection.area);
  const [selectedFuelType, setSelectedFuelType] = useState(initialFuelTypeSelection.fuelType);
  const [fetchedAt, setFetchedAt] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState("");
  const [areaStorageError, setAreaStorageError] = useState(initialAreaSelection.error);
  const [fuelTypeStorageError, setFuelTypeStorageError] = useState(initialFuelTypeSelection.error);
  const fuelPriceRequestRef = useRef(null);

  const loadFuelPrices = useCallback(async () => {
    if (fuelPriceRequestRef.current) return;
    const controller = new AbortController();
    fuelPriceRequestRef.current = controller;
    setIsLoading(true);
    setError("");
    try {
      const response = await fetch(`${process.env.API_BASE_URL}/api/fuel-prices`, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      const payload = await readApiResponse(response);
      if (!payload || !Array.isArray(payload.fuelPrices)) {
        throw new Error("The fuel price list is invalid.");
      }
      setFuelPrices(payload.fuelPrices);
      setFetchedAt(payload.fetchedAt ?? null);
      setHasLoaded(true);
    } catch (loadError) {
      if (loadError.name !== "AbortError") {
        setError(loadError instanceof Error ? loadError.message : "Unable to load fuel prices.");
      }
    } finally {
      if (fuelPriceRequestRef.current === controller) {
        fuelPriceRequestRef.current = null;
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadFuelPrices();
    const intervalId = window.setInterval(loadFuelPrices, 4 * 60 * 60_000);
    return () => {
      window.clearInterval(intervalId);
      fuelPriceRequestRef.current?.abort();
      fuelPriceRequestRef.current = null;
    };
  }, [loadFuelPrices]);

  const fuelTypes = useMemo(
    () => [...new Set(fuelPrices.map((row) => row.fueltype).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b)),
    [fuelPrices],
  );
  const fuelTypeOptions = useMemo(() => {
    const availableFuelTypes = new Set(fuelTypes);
    return [
      { value: "", label: "All fuel types" },
      ...(selectedFuelType && !availableFuelTypes.has(selectedFuelType)
        ? [{ value: selectedFuelType, label: selectedFuelType }]
        : []),
      ...fuelTypes.map((fuelType) => ({ value: fuelType, label: fuelType })),
    ];
  }, [fuelTypes, selectedFuelType]);
  const visibleFuelPrices = useMemo(() => {
    return fuelPrices
      .filter((row) => {
        const address = String(row.address ?? "").toLocaleLowerCase();
        if (selectedArea === "riverstone") return address.includes("riverstone");
        if (selectedArea === "marsden-park") return address.includes("marsden park");
        return address.includes("riverstone") || address.includes("marsden park");
      })
      .filter((row) => !selectedFuelType || row.fueltype === selectedFuelType)
      .sort((a, b) => {
        const priceA = a.price == null || a.price === "" ? Number.NaN : Number(a.price);
        const priceB = b.price == null || b.price === "" ? Number.NaN : Number(b.price);
        const priceDifference = Number.isFinite(priceA) && Number.isFinite(priceB)
          ? priceA - priceB
          : Number.isFinite(priceA) ? -1 : Number.isFinite(priceB) ? 1 : 0;
        return priceDifference || String(a.stationname ?? "").localeCompare(String(b.stationname ?? ""));
      });
  }, [fuelPrices, selectedArea, selectedFuelType]);

  const latestSyncTime = useMemo(
    () => fuelPrices.reduce((latest, row) => {
      const updatedAt = row.updated_at;
      if (!updatedAt || !Number.isFinite(Date.parse(updatedAt))) return latest;
      return !latest || Date.parse(updatedAt) > Date.parse(latest) ? updatedAt : latest;
    }, null),
    [fuelPrices],
  );
  const formattedFetchTime = latestSyncTime
    ? formatFuelTimestamp(latestSyncTime)
    : formatFetchTime(fetchedAt);

  function selectFuelArea(areaId) {
    setSelectedArea(areaId);
    try {
      window.localStorage.setItem(fuelAreaSelectionStorageKey, areaId);
      setAreaStorageError("");
    } catch (storageError) {
      console.error("Unable to save the selected fuel location:", storageError);
      setAreaStorageError("Your fuel location selection could not be saved in this browser.");
    }
  }

  function selectFuelType(fuelType) {
    setSelectedFuelType(fuelType);
    try {
      if (fuelType) {
        window.localStorage.setItem(fuelTypeSelectionStorageKey, fuelType);
      } else {
        window.localStorage.removeItem(fuelTypeSelectionStorageKey);
      }
      setFuelTypeStorageError("");
    } catch (storageError) {
      console.error("Unable to save the selected fuel type:", storageError);
      setFuelTypeStorageError("Your fuel type selection could not be saved in this browser.");
    }
  }

  return (
    <main className="page">
      <DashboardHeader activePage="fuel-price" onNavigate={onNavigate} />
      <p
        className="last-updated"
        aria-live="polite"
        aria-label={formattedFetchTime ? `Last updated ${formattedFetchTime}` : "Last updated time unavailable"}
      >
        Last updated: {formattedFetchTime || "—"}
      </p>
      <section className="fuel-section" aria-label="Riverstone and Marsden Park fuel prices">
        <div className="fuel-heading">
          <div className="filter-copy">
            <span className="section-eyebrow">TARGET AREA FUEL PRICES</span>
            <span className="filter-caption">Riverstone and Marsden Park stations. FuelCheck syncs every four hours.</span>
          </div>
          <div className="fuel-heading-meta">
            <span className="fuel-result-count" aria-live="polite">
              {visibleFuelPrices.length} {visibleFuelPrices.length === 1 ? "price" : "prices"}
            </span>
          </div>
        </div>
        <div className="fuel-controls">
          <FuelFilterDropdown
            label="Location"
            icon="fa-location-dot"
            selectedValue={selectedArea}
            options={fuelAreas.map(({ id, name }) => ({ value: id, label: name }))}
            onApply={selectFuelArea}
          />
          <FuelFilterDropdown
            label="Fuel type"
            icon="fa-gas-pump"
            selectedValue={selectedFuelType}
            options={fuelTypeOptions}
            onApply={selectFuelType}
          />
        </div>
        {error && <div className="error fuel-error" role="alert">{error}</div>}
        {areaStorageError && <div className="error fuel-error" role="alert">{areaStorageError}</div>}
        {fuelTypeStorageError && <div className="error fuel-error" role="alert">{fuelTypeStorageError}</div>}
        <div
          className="fuel-table-scroll"
          id="fuel-prices-panel"
          role="region"
          aria-label="Filtered fuel prices"
          tabIndex={0}
        >
          <table className="fuel-price-table">
            <thead>
              <tr>
                <th scope="col">Station</th>
                <th scope="col">Brand</th>
                <th scope="col">Fuel type</th>
                <th scope="col" className="fuel-price-cell">Price</th>
                <th scope="col">Price updated</th>
              </tr>
            </thead>
            <tbody>
              {visibleFuelPrices.map((row) => (
                <tr key={`${row.stationcode}:${row.fueltype}`}>
                  <td>
                    <span className="fuel-station-name">{row.stationname || "Unknown station"}</span>
                    <span className="fuel-station-address">{row.address || "Address unavailable"}</span>
                  </td>
                  <td>{row.brand || "—"}</td>
                  <td><span className="fuel-type-badge">{row.fueltype || "—"}</span></td>
                  <td className="fuel-price-cell">{formatFuelPrice(row.price)}</td>
                  <td>{formatFuelTimestamp(row.lastupdated)}</td>
                </tr>
              ))}
              {!visibleFuelPrices.length && (
                <tr>
                  <td className="fuel-empty" colSpan={5}>
                    {isLoading && !hasLoaded
                      ? "Loading fuel prices..."
                      : fuelPrices.length
                        ? "No prices match this location and fuel type."
                        : "No fuel prices are currently available."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <PageFooter />
    </main>
  );
}

function formatDepartureTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-AU", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Australia/Sydney",
  }).format(date);
}

function formatTimeUntilDeparture(value, now) {
  const departureTime = Date.parse(value);
  if (!Number.isFinite(departureTime)) return "";
  const minutesUntilDeparture = Math.max(0, Math.ceil((departureTime - now) / 60_000));
  if (minutesUntilDeparture === 0) return "Departing now";
  if (minutesUntilDeparture < 60) return `in ${minutesUntilDeparture} min`;
  const hours = Math.floor(minutesUntilDeparture / 60);
  const minutes = minutesUntilDeparture % 60;
  return `in ${hours}h${minutes ? ` ${minutes}m` : ""}`;
}

function TrainInfoButton({ departure, speechText }) {
  const [isOpen, setIsOpen] = useState(false);
  const tooltipId = useId();

  return (
    <span
      className={`train-info${isOpen ? " is-open" : ""}`}
      onMouseLeave={() => setIsOpen(false)}
    >
      <button
        className="train-info-button"
        type="button"
        aria-label={`Service information for ${departure.service_number || "train"} to ${departure.destination || "destination"}`}
        aria-describedby={tooltipId}
        onClick={() => setIsOpen((open) => !open)}
        onBlur={(event) => {
          if (!event.currentTarget.parentElement.matches(":hover")) setIsOpen(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setIsOpen(false);
            event.currentTarget.blur();
          }
        }}
      >
        <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />
      </button>
      <span className="train-tooltip" id={tooltipId} role="tooltip">
        {speechText}
      </span>
    </span>
  );
}

function TrainPage({ onNavigate }) {
  const [initialStationSelection] = useState(readStoredTrainStation);
  const [stations, setStations] = useState([]);
  const [selectedStopId, setSelectedStopId] = useState("");
  const [departures, setDepartures] = useState([]);
  const [fetchedAt, setFetchedAt] = useState(null);
  const [now, setNow] = useState(Date.now);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState("");
  const [stationStorageError, setStationStorageError] = useState(initialStationSelection.error);

  useEffect(() => {
    const intervalId = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    let isMounted = true;
    async function loadStations() {
      try {
        const response = await fetch(`${process.env.API_BASE_URL}/api/trains/stations`, {
          headers: { Accept: "application/json" },
        });
        const payload = await readApiResponse(response);
        if (!Array.isArray(payload.stations)) throw new Error("The train station list is invalid.");
        if (isMounted) {
          setStations(payload.stations);
          const savedStation = payload.stations.find(
            (station) => station.stopId === initialStationSelection.stopId,
          );
          const stopId = savedStation?.stopId ?? payload.stations[0]?.stopId ?? "";
          setSelectedStopId(stopId);
          if (!stopId) setIsLoading(false);
        }
      } catch (loadError) {
        if (isMounted) {
          setError(loadError instanceof Error ? loadError.message : "Unable to load train stations.");
          setIsLoading(false);
        }
      }
    }
    loadStations();
    return () => { isMounted = false; };
  }, []);

  function selectStation(stopId) {
    setSelectedStopId(stopId);
    try {
      window.localStorage.setItem(trainStationStorageKey, stopId);
      setStationStorageError("");
    } catch (storageError) {
      console.error("Unable to save the selected train station:", storageError);
      setStationStorageError("Your train station selection could not be saved in this browser.");
    }
  }

  function handleStationTabKeyDown(event, currentIndex) {
    let nextIndex;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % stations.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + stations.length) % stations.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = stations.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    selectStation(stations[nextIndex].stopId);
    event.currentTarget.parentElement
      ?.querySelectorAll('[role="tab"]')[nextIndex]
      ?.focus();
  }

  useEffect(() => {
    if (!selectedStopId) return undefined;
    let isMounted = true;
    async function loadDepartures() {
      try {
        const response = await fetch(
          `${process.env.API_BASE_URL}/api/trains?stopId=${encodeURIComponent(selectedStopId)}`,
          { headers: { Accept: "application/json" } },
        );
        const payload = await readApiResponse(response);
        if (!Array.isArray(payload.departures)) throw new Error("The train departure list is invalid.");
        if (isMounted) {
          setDepartures(payload.departures);
          setFetchedAt(payload.fetchedAt ?? null);
          setHasLoaded(true);
          setError("");
        }
      } catch (loadError) {
        if (isMounted) {
          setError(loadError instanceof Error ? loadError.message : "Unable to load train departures.");
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }
    setIsLoading(true);
    setDepartures([]);
    setFetchedAt(null);
    loadDepartures();
    const intervalId = window.setInterval(loadDepartures, 12000);
    return () => {
      isMounted = false;
      window.clearInterval(intervalId);
    };
  }, [selectedStopId]);

  const selectedStation = stations.find((station) => station.stopId === selectedStopId);
  const formattedFetchTime = formatFetchTime(fetchedAt);

  return (
    <main className="page">
      <DashboardHeader activePage="train" onNavigate={onNavigate} />
      <p
        className="last-updated"
        aria-live="polite"
        aria-label={formattedFetchTime ? `Last updated ${formattedFetchTime}` : "Last updated time unavailable"}
      >
        Last updated: {formattedFetchTime || "—"}
      </p>
      <section className="train-section" aria-label="Train departures">
        <div className="train-heading">
          <div>
            <span className="section-eyebrow">LIVE DEPARTURES</span>
            <p className="filter-caption">
              {selectedStation ? `Departures from ${selectedStation.name}` : "Choose a station"}
            </p>
          </div>
          <div className="train-heading-meta">
            <span className="train-result-count">
              {departures.length} {departures.length === 1 ? "service" : "services"}
            </span>
            <span className="train-refresh-note">
              <span className="train-live-dot" aria-hidden="true" />
              Updates every 12 seconds
            </span>
          </div>
        </div>
        <div className="train-station-tabs" role="tablist" aria-label="Train station">
          {stations.map((station, index) => (
            <button
              key={station.stopId}
              id={`train-station-${station.stopId}`}
              className={`train-station-tab${selectedStopId === station.stopId ? " is-active" : ""}`}
              type="button"
              role="tab"
              aria-selected={selectedStopId === station.stopId}
              aria-controls="train-departures-panel"
              tabIndex={selectedStopId === station.stopId ? 0 : -1}
              onClick={() => selectStation(station.stopId)}
              onKeyDown={(event) => handleStationTabKeyDown(event, index)}
            >
              {station.name}
            </button>
          ))}
        </div>
        {error && <div className="error" role="alert">{error}</div>}
        {stationStorageError && <div className="error" role="alert">{stationStorageError}</div>}
        <p className="train-table-hint">Scroll to view all departure details</p>
        <div
          className="train-table-scroll"
          id="train-departures-panel"
          role="tabpanel"
          aria-label={selectedStopId ? undefined : "Train departures"}
          aria-labelledby={selectedStopId ? `train-station-${selectedStopId}` : undefined}
          tabIndex={0}
        >
          <table className="train-table">
            <thead>
              <tr>
                <th scope="col">Info</th>
                <th scope="col">Line</th>
                <th scope="col">Destination</th>
                <th scope="col">Scheduled</th>
                <th scope="col">Estimated</th>
                <th scope="col">Status</th>
                <th scope="col">Platform</th>
              </tr>
            </thead>
            <tbody>
              {departures.map((departure) => {
                const status = departure.status || "Status unavailable";
                const normalizedStatus = String(status).toUpperCase();
                const delayMinutes = Number(normalizedStatus.match(/^LATE\s+(\d+)/)?.[1]);
                const statusClass = normalizedStatus.startsWith("EARLY")
                  ? "early"
                  : normalizedStatus.startsWith("LATE")
                    ? delayMinutes > 2 ? "late-major" : "delayed"
                    : normalizedStatus === "ON TIME"
                      ? "on-time"
                      : normalizedStatus === "CANCELLED"
                        ? "cancelled"
                        : "status-unavailable";
                const speechText = String(departure.speech_text ?? "").trim();
                return (
                  <tr key={departure.id} className={`train-row-${statusClass}`}>
                    <td className="train-info-cell">
                      {speechText ? (
                        <TrainInfoButton departure={departure} speechText={speechText} />
                      ) : null}
                    </td>
                    <td>
                      <span className="train-line">{departure.service_number || "—"}</span>
                    </td>
                    <td>
                      <span className="train-destination">{departure.destination || "Train service"}</span>
                      <span className="train-countdown">
                        {formatTimeUntilDeparture(departure.estimated_departure, now)}
                      </span>
                    </td>
                    <td className="train-table-time">{formatDepartureTime(departure.planned_departure)}</td>
                    <td className="train-table-time">
                      {formatDepartureTime(departure.estimated_departure)}
                      {departure.estimated_departure !== departure.planned_departure && (
                        <span className="train-time-note">Live estimate</span>
                      )}
                    </td>
                    <td>
                      <span className={`train-status train-status-${statusClass}`}>
                        <span className="train-status-dot" aria-hidden="true" />
                        {status}
                      </span>
                    </td>
                    <td>
                      {departure.platform
                        ? <span className="train-platform">{departure.platform}</span>
                        : <span className="train-unavailable">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!departures.length && (
            <p className="train-empty" role={isLoading ? "status" : undefined}>
              {isLoading ? "Loading train departures..." : hasLoaded ? "No upcoming departures available." : "No train departures available."}
            </p>
          )}
        </div>
      </section>
      <PageFooter />
    </main>
  );
}

function CarParkPage({ onNavigate }) {
  const [initialSuburbSelection] = useState(readStoredSuburbSelection);
  const [carparks, setCarparks] = useState([]);
  const [selectedSuburbs, setSelectedSuburbs] = useState(initialSuburbSelection.selectedSuburbs);
  const [draftSuburbs, setDraftSuburbs] = useState(null);
  const [isSuburbMenuOpen, setIsSuburbMenuOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState("");
  const [suburbStorageError, setSuburbStorageError] = useState(initialSuburbSelection.error);
  const [fetchedAt, setFetchedAt] = useState(null);
  const suburbTriggerRef = useRef(null);
  const firstSuburbOptionRef = useRef(null);
  const carparkRequestRef = useRef(null);

  const loadCarparks = useCallback(async () => {
    if (carparkRequestRef.current) return;
    const controller = new AbortController();
    carparkRequestRef.current = controller;
    setIsLoading(true);
    setError("");
    try {
      const response = await fetch(`${process.env.API_BASE_URL}/api/carparks`, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      const payload = await readApiResponse(response);
      setCarparks(Array.isArray(payload.carparks) ? payload.carparks : []);
      setFetchedAt(payload.fetchedAt ?? null);
      setHasLoaded(true);
    } catch (loadError) {
      if (loadError.name !== "AbortError") {
        setError(loadError instanceof Error ? loadError.message : "Unable to load car park data.");
      }
    } finally {
      if (carparkRequestRef.current === controller) {
        carparkRequestRef.current = null;
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadCarparks();
    const intervalId = window.setInterval(loadCarparks, 12000);
    return () => {
      window.clearInterval(intervalId);
      carparkRequestRef.current?.abort();
      carparkRequestRef.current = null;
    };
  }, [loadCarparks]);

  useEffect(() => {
    if (!isSuburbMenuOpen) return undefined;

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setIsSuburbMenuOpen(false);
      }
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (firstSuburbOptionRef.current) {
      firstSuburbOptionRef.current.focus();
    } else {
      document.getElementById("suburb-dialog-close")?.focus();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      suburbTriggerRef.current?.focus();
    };
  }, [isSuburbMenuOpen]);

  const suburbs = useMemo(
    () => [...new Set(carparks.map((park) => park.suburb?.trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b)),
    [carparks],
  );
  const matches = useMemo(
    () => [...(selectedSuburbs === null
      ? carparks
      : carparks.filter((park) => selectedSuburbs.includes(park.suburb?.trim())))]
      .sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""))),
    [carparks, selectedSuburbs],
  );

  const selectedSuburbCount = selectedSuburbs === null ? suburbs.length : selectedSuburbs.length;
  const draftSuburbCount = draftSuburbs === null ? suburbs.length : draftSuburbs.length;
  const formattedFetchTime = formatFetchTime(fetchedAt);

  return (
    <main className="page">
      <DashboardHeader activePage="car-park" onNavigate={onNavigate} />
      <p
        className="last-updated"
        aria-live="polite"
        aria-label={formattedFetchTime ? `Last updated ${formattedFetchTime}` : "Last updated time unavailable"}
      >
        Last updated: {formattedFetchTime || "—"}
      </p>
      <div className="station-toolbar" id="car-park">
        <div className="filter-copy">
          <span className="section-eyebrow">PARKING LOCATIONS</span>
          <span className="filter-caption">Choose suburbs to narrow the results</span>
        </div>
        <div className="suburb-control">
          <button
            ref={suburbTriggerRef}
            className="suburb-trigger"
            type="button"
            aria-expanded={isSuburbMenuOpen}
            aria-controls="suburb-dialog"
            onClick={() => {
              setDraftSuburbs(selectedSuburbs);
              setIsSuburbMenuOpen(true);
            }}
          >
            <i className="suburb-icon fa-solid fa-location-dot" aria-hidden="true" />
            <span>Suburbs</span>
            <span className="suburb-count">
              {selectedSuburbs === null ? "All" : `${selectedSuburbCount}/${suburbs.length}`}
            </span>
            <span className={`suburb-chevron${isSuburbMenuOpen ? " is-open" : ""}`} aria-hidden="true">⌄</span>
          </button>
          <span className="suburb-hint" aria-live="polite">
            {selectedSuburbs === null
              ? `Showing data for: ${suburbs.join(", ") || "no suburbs available"}`
              : `Showing data for: ${selectedSuburbs.join(", ")}`}
          </span>
        </div>
      </div>
      {isSuburbMenuOpen && (
        <div
          className="suburb-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setDraftSuburbs(selectedSuburbs);
              setIsSuburbMenuOpen(false);
            }
          }}
        >
          <section
            className="suburb-menu"
            id="suburb-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="suburb-dialog-title"
            onKeyDown={(event) => {
              if (event.key !== "Tab") return;
              const focusableItems = event.currentTarget.querySelectorAll("button:not(:disabled), input:not(:disabled)");
              const firstItem = focusableItems[0];
              const lastItem = focusableItems[focusableItems.length - 1];
              if (event.shiftKey && document.activeElement === firstItem) {
                event.preventDefault();
                lastItem?.focus();
              } else if (!event.shiftKey && document.activeElement === lastItem) {
                event.preventDefault();
                firstItem?.focus();
              }
            }}
          >
            <div className="suburb-menu-heading">
              <div>
                <span className="suburb-dialog-eyebrow">CAR PARK FILTER</span>
                <h2 id="suburb-dialog-title">Select suburbs</h2>
                <p>{draftSuburbCount} of {suburbs.length} suburbs selected</p>
              </div>
              <button
                id="suburb-dialog-close"
                className="suburb-close"
                type="button"
                aria-label="Close suburb selector"
                onClick={() => {
                  setDraftSuburbs(selectedSuburbs);
                  setIsSuburbMenuOpen(false);
                }}
              >
                ×
              </button>
            </div>
            <div className="suburb-menu-actions">
              <span>Choose the areas to include in your car park results.</span>
              <div>
                <button type="button" onClick={() => setDraftSuburbs(null)}>Select all</button>
                <button type="button" onClick={() => setDraftSuburbs([])}>Clear</button>
              </div>
            </div>
            <div className="suburb-options" role="group" aria-label="Available suburbs">
              {suburbs.length ? suburbs.map((suburb, index) => {
                const isSelected = draftSuburbs === null || draftSuburbs.includes(suburb);
                return (
                  <label className="suburb-option" key={suburb}>
                    <input
                      ref={index === 0 ? firstSuburbOptionRef : undefined}
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => {
                        const currentSelection = draftSuburbs ?? suburbs;
                        const nextSelection = isSelected
                          ? currentSelection.filter((item) => item !== suburb)
                          : [...currentSelection, suburb];
                        setDraftSuburbs(nextSelection.length === suburbs.length ? null : nextSelection);
                      }}
                    />
                    <span>{suburb}</span>
                  </label>
                );
              }) : <p className="suburb-empty">No suburbs available</p>}
            </div>
            <div className="suburb-menu-footer">
              <button
                className="suburb-cancel"
                type="button"
                onClick={() => {
                  setDraftSuburbs(selectedSuburbs);
                  setIsSuburbMenuOpen(false);
                }}
              >
                Cancel
              </button>
              <button
                className="suburb-save"
                type="button"
                onClick={() => {
                  try {
                    window.localStorage.setItem(
                      suburbSelectionStorageKey,
                      JSON.stringify(draftSuburbs),
                    );
                    setSuburbStorageError("");
                  } catch (storageError) {
                    console.error("Unable to save the suburb selection:", storageError);
                    setSuburbStorageError(
                      "Your suburb selection was applied but could not be saved in this browser.",
                    );
                  }
                  setSelectedSuburbs(draftSuburbs);
                  setIsSuburbMenuOpen(false);
                }}
              >
                Save selection
              </button>
            </div>
          </section>
        </div>
      )}
      {error && <div className="error" role="alert">{error}</div>}
      {suburbStorageError && <div className="error" role="alert">{suburbStorageError}</div>}
      <div className="tablewrap">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Suburbs</th>
                <th scope="col" className="num">Capacity</th>
                <th scope="col" className="num">Occupied</th>
                <th scope="col" className="num">Available</th>
                <th scope="col" className="availability-cell">Free %</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((park) => <CarParkRow key={park.id} park={park} />)}
              {!matches.length && (
                <tr>
                  <td className="empty" colSpan={5}>
                    {selectedSuburbs !== null && selectedSuburbCount === 0
                      ? "Select at least one suburb to view results"
                      : isLoading && !hasLoaded
                        ? "Loading suburb data..."
                        : "No suburb data available"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <PageFooter />
    </main>
  );
}

function normalizePathname(pathname) {
  return pathname.toLowerCase().replace(/\/+$/, "") || "/";
}

function NotFoundPage({ onNavigate }) {
  return (
    <main className="page">
      <DashboardHeader activePage="" onNavigate={onNavigate} />
      <div className="error" role="alert">
        Page not found. <a href="/" onClick={(event) => handleNavigation(event, "/", onNavigate)}>Return to Car Park</a>
      </div>
    </main>
  );
}

export default function App() {
  const [pathname, setPathname] = useState(() => normalizePathname(window.location.pathname));

  useEffect(() => {
    const handlePopState = () => setPathname(normalizePathname(window.location.pathname));
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  function navigate(path) {
    window.history.pushState({}, "", path);
    setPathname(normalizePathname(path));
  }

  if (pathname === "/") return <CarParkPage onNavigate={navigate} />;
  if (pathname === "/train") return <TrainPage onNavigate={navigate} />;
  if (pathname === "/fuel-price") {
    return <FuelPricePage onNavigate={navigate} />;
  }
  return <NotFoundPage onNavigate={navigate} />;
}
