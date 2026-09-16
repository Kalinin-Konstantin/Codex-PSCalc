import { readFile, writeFile } from "node:fs/promises";

const ROOT = new URL("../", import.meta.url);
const GENERATED = new URL("src/data/generated/", ROOT);
const TOKEN_FILE = "/Users/konstantin/.codex/automations/wildberries/wb_api_token.txt";
const CACHE_DIR = process.env.WB_TARIFFS_CACHE_DIR || "";
const BOX_TYPE_IDS = {
  box: 2,
  pallet: 5,
  supersafe: 6
};

const currentMoscowDate = () =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());

const date = process.env.WB_TARIFF_DATE || currentMoscowDate();

const parseRub = (value) => {
  if (value == null || value === "" || value === "-") return null;
  const normalized = String(value).replace(/\s/g, "").replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
};

const round = (value) => (value == null ? null : Math.round((value + Number.EPSILON) * 100) / 100);

async function readJson(path) {
  return JSON.parse(await readFile(new URL(path, ROOT), "utf8"));
}

async function readToken() {
  const fromEnv = process.env.WB_API_TOKEN || process.env.WILDBERRIES_API_TOKEN;
  if (fromEnv) return fromEnv.trim();
  return (await readFile(TOKEN_FILE, "utf8")).trim();
}

async function fetchJson(url, token) {
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`WB API ${response.status} for ${url}: ${body.slice(0, 500)}`);
  }
  return response.json();
}

async function fetchAcceptanceJson(token) {
  const url = "https://common-api.wildberries.ru/api/tariffs/v1/acceptance/coefficients";
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`WB API ${response.status} for ${url}: ${body.slice(0, 500)}`);
  }
  return response.json();
}

async function loadApiJson(cacheName, url, token) {
  if (CACHE_DIR) {
    try {
      return JSON.parse(await readFile(`${CACHE_DIR}/${cacheName}_${date}.json`, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return fetchJson(url, token);
}

async function loadAcceptanceJson(token) {
  if (CACHE_DIR) {
    try {
      return JSON.parse(await readFile(`${CACHE_DIR}/wb_acceptance_${date}.json`, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return fetchAcceptanceJson(token);
}

function byWarehouse(rows) {
  return new Map(rows.map((row) => [row.warehouseName, row]));
}

function normalizeBox(row) {
  if (!row) return null;
  return {
    deliveryBaseRub: parseRub(row.boxDeliveryBase),
    deliveryAdditionalLiterRub: parseRub(row.boxDeliveryLiter),
    deliveryCoefPercent: parseRub(row.boxDeliveryCoefExpr),
    marketplaceDeliveryBaseRub: parseRub(row.boxDeliveryMarketplaceBase),
    marketplaceDeliveryAdditionalLiterRub: parseRub(row.boxDeliveryMarketplaceLiter),
    marketplaceDeliveryCoefPercent: parseRub(row.boxDeliveryMarketplaceCoefExpr),
    storageBaseRub: parseRub(row.boxStorageBase),
    storageAdditionalLiterRub: parseRub(row.boxStorageLiter),
    storageCoefPercent: parseRub(row.boxStorageCoefExpr),
    geoName: row.geoName || ""
  };
}

function normalizePallet(row) {
  if (!row) return null;
  return {
    deliveryBaseRub: parseRub(row.palletDeliveryValueBase),
    deliveryAdditionalLiterRub: parseRub(row.palletDeliveryValueLiter),
    deliveryCoefPercent: parseRub(row.palletDeliveryExpr),
    storagePalletDayRub: parseRub(row.palletStorageValueExpr),
    storageCoefPercent: parseRub(row.palletStorageExpr)
  };
}

function normalizeAcceptance(row) {
  if (!row) return null;
  return {
    date: row.date,
    warehouseID: row.warehouseID,
    allowUnload: Boolean(row.allowUnload),
    coefficient: row.coefficient,
    boxTypeID: row.boxTypeID,
    storageCoefPercent: parseRub(row.storageCoef),
    deliveryCoefPercent: parseRub(row.deliveryCoef),
    deliveryBaseLiterRub: parseRub(row.deliveryBaseLiter),
    deliveryAdditionalLiterRub: parseRub(row.deliveryAdditionalLiter),
    storageBaseLiterRub: parseRub(row.storageBaseLiter),
    storageAdditionalLiterRub: parseRub(row.storageAdditionalLiter),
    isSortingCenter: Boolean(row.isSortingCenter)
  };
}

function isSupportedWarehouseName(warehouseName) {
  return !warehouseName.includes(": Питание");
}

function isGenericWarehouseAlias(rowWarehouseName, warehouseName) {
  return rowWarehouseName?.startsWith(`${warehouseName} (`) && !rowWarehouseName.includes(":");
}

function pickAcceptance(rows, warehouseName, boxTypeID) {
  const matchesTypeDate = (row) => row.boxTypeID === boxTypeID && row.date?.startsWith(date);
  return (
    rows.find((row) => row.warehouseName === warehouseName && matchesTypeDate(row)) ??
    rows.find((row) => isGenericWarehouseAlias(row.warehouseName, warehouseName) && matchesTypeDate(row)) ??
    null
  );
}

const token = await readToken();
const [boxResponse, palletResponse, acceptanceResponse, logistics] = await Promise.all([
  loadApiJson("wb_box", `https://common-api.wildberries.ru/api/v1/tariffs/box?date=${date}`, token),
  loadApiJson("wb_pallet", `https://common-api.wildberries.ru/api/v1/tariffs/pallet?date=${date}`, token),
  loadAcceptanceJson(token),
  readJson("src/data/generated/logistics-assumptions.json")
]);
const acceptanceRows = Array.isArray(acceptanceResponse) ? acceptanceResponse : [];
const fallbackWarehouses = new Map(
  (logistics.wildberriesLogistics?.warehouses ?? []).map((warehouse) => [warehouse.name, warehouse])
);

const boxRows = boxResponse.response?.data?.warehouseList ?? [];
const palletRows = palletResponse.response?.data?.warehouseList ?? [];
const boxMap = byWarehouse(boxRows);
const palletMap = byWarehouse(palletRows);
const warehouseNames = Array.from(new Set([...boxMap.keys(), ...palletMap.keys()]))
  .filter(isSupportedWarehouseName)
  .sort((a, b) => a.localeCompare(b, "ru"));
if (warehouseNames.length === 0) {
  throw new Error("WB API returned no supported warehouses; tariff snapshot was not written");
}
const previousNames = new Set((logistics.wildberriesLogistics?.warehouses ?? []).map((warehouse) => warehouse.name));
if (previousNames.size >= 20) {
  const overlap = warehouseNames.filter((name) => previousNames.has(name)).length;
  if (overlap < previousNames.size * 0.8) {
    throw new Error(`WB API returned an incomplete warehouse list (${overlap}/${previousNames.size} known warehouses); tariff snapshot was not written`);
  }
}

logistics.wildberriesLogistics = {
  source: "WB API: /api/v1/tariffs/box, /api/v1/tariffs/pallet, /api/tariffs/v1/acceptance/coefficients",
  commissionSource: "commission-3.xlsx; WB API kgvpPickup is not mapped to FBO",
  status: acceptanceResponse === null
    ? "official WB API import; acceptance tariffs preserved from the last available snapshot"
    : "official WB API import",
  calculationDate: date,
  importedAt: new Date().toISOString(),
  dtTillMax: boxResponse.response?.data?.dtTillMax ?? palletResponse.response?.data?.dtTillMax ?? null,
  boxTypeIds: BOX_TYPE_IDS,
  defaultSupplyType: "box",
  defaultLocalizationIndex: 1,
  smallVolumeBands: [
    { minLiter: 0.001, maxLiter: 0.2, rub: 23 },
    { minLiter: 0.201, maxLiter: 0.4, rub: 26 },
    { minLiter: 0.401, maxLiter: 0.6, rub: 29 },
    { minLiter: 0.601, maxLiter: 0.8, rub: 30 },
    { minLiter: 0.801, maxLiter: 1, rub: 32 }
  ],
  firstLiterRub: 46,
  extraLiterRub: 14,
  storagePalletDayRub: 23,
  defaultKtr: 1,
  calculationRules: {
    fboLogistics: "deliveryTariff(volumeLiters, wbSupplyType) * localizationIndex",
    fboAcceptanceBox: "if allowUnload=true and coefficient<=0: free; if coefficient>0: 1.7 * volumeLiters * coefficient; otherwise warn that supply is unavailable",
    fboAcceptancePallet: "if allowUnload=true and coefficient<=0: free; if coefficient>0: 500 * coefficient / itemsPerPallet; otherwise warn that supply is unavailable",
    fboStorageBox: "(storageBaseRub + max(0, volumeLiters - 1) * storageAdditionalLiterRub) * storageDays",
    fboStoragePallet: "acceptance.storageBaseLiterRub * storageDays / itemsPerPallet; fallback to pallet.storagePalletDayRub only if acceptance storage is unavailable",
    fbsLogistics: "marketplaceDeliveryTariff(volumeLiters) from WB box tariffs",
    dbs: "no WB marketplace logistics in current model"
  },
  warehouses: warehouseNames.map((name) => {
    const box = normalizeBox(boxMap.get(name));
    const pallet = normalizePallet(palletMap.get(name));
    const fallbackAcceptance = fallbackWarehouses.get(name)?.acceptance;
    return {
      name,
      geoName: box?.geoName ?? "",
      warehouseCoeff: (box?.deliveryCoefPercent ?? pallet?.deliveryCoefPercent ?? 100) / 100,
      fbsCoeff: (box?.marketplaceDeliveryCoefPercent ?? box?.deliveryCoefPercent ?? 100) / 100,
      box,
      pallet,
      acceptance: {
        box: normalizeAcceptance(pickAcceptance(acceptanceRows, name, BOX_TYPE_IDS.box)) ?? fallbackAcceptance?.box ?? null,
        pallet: normalizeAcceptance(pickAcceptance(acceptanceRows, name, BOX_TYPE_IDS.pallet)) ?? fallbackAcceptance?.pallet ?? null,
        supersafe: normalizeAcceptance(pickAcceptance(acceptanceRows, name, BOX_TYPE_IDS.supersafe)) ?? fallbackAcceptance?.supersafe ?? null
      }
    };
  })
};

await writeFile(new URL("logistics-assumptions.json", GENERATED), `${JSON.stringify(logistics, null, 2)}\n`, "utf8");

console.log(`Imported WB logistics for ${date}: ${warehouseNames.length} warehouses. WB commissions remain sourced from commission-3.xlsx`);
