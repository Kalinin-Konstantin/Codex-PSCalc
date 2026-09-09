import type { CalculatorSettings, SkuInput } from "./types";

export type SellerRecord = {
  id: string;
  name: string;
  ownerId: string;
  ownerEmail?: string;
};

export type SavedCalculationRecord = {
  id: string;
  sellerId: string;
  name: string;
  updatedAt: string;
};

export type CalculationSnapshot = {
  version: 1;
  skus: SkuInput[];
  settings: CalculatorSettings;
};

export type LoadedCalculation = SavedCalculationRecord & {
  snapshot: CalculationSnapshot;
};

export type CalculatorWorkspace = {
  sellers: SellerRecord[];
  calculations: SavedCalculationRecord[];
  defaultSettings: CalculatorSettings;
  ownerId: string;
  ownerEmail?: string;
  canEdit: boolean;
  selectedSellerId: string;
  selectedCalculationId: string;
  loadedCalculation: LoadedCalculation | null;
  notice?: string;
};

export function isCalculationSnapshot(value: unknown): value is CalculationSnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as Partial<CalculationSnapshot>;
  return snapshot.version === 1 && Array.isArray(snapshot.skus) && Boolean(snapshot.settings);
}

export function hydrateCalculatorSettings(baseSettings: CalculatorSettings, value: unknown): CalculatorSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return baseSettings;
  const settings = withoutUndefined(value as Partial<CalculatorSettings>);

  return {
    ...baseSettings,
    ...settings,
    wbFastHandoverType: normalizeWbFastHandoverType(settings.wbFastHandoverType, baseSettings.wbFastHandoverType),
    ozonFastHandoverType: normalizeOzonFastHandoverType(settings.ozonFastHandoverType, baseSettings.ozonFastHandoverType),
    warehouseOperationGroups: mergeRecord(baseSettings.warehouseOperationGroups, settings.warehouseOperationGroups),
    warehouseOperationMarkupPercents: mergeRecord(baseSettings.warehouseOperationMarkupPercents, settings.warehouseOperationMarkupPercents),
    warehouseOperationRowMarkupPercents: mergeRecord(baseSettings.warehouseOperationRowMarkupPercents, settings.warehouseOperationRowMarkupPercents),
    warehouseReceivingMarkupPercents: mergeRecord(baseSettings.warehouseReceivingMarkupPercents, settings.warehouseReceivingMarkupPercents),
    warehouseStorageMarkupPercents: mergeRecord(baseSettings.warehouseStorageMarkupPercents, settings.warehouseStorageMarkupPercents),
    warehouseFulfillmentExtraOperations: mergeRecord(baseSettings.warehouseFulfillmentExtraOperations, settings.warehouseFulfillmentExtraOperations)
  };
}

function normalizeWbFastHandoverType(value: unknown, fallback: CalculatorSettings["wbFastHandoverType"]): CalculatorSettings["wbFastHandoverType"] {
  return value === "under_13" || value === "from_13_to_42" || value === "from_42_to_48" ? value : fallback;
}

function normalizeOzonFastHandoverType(value: unknown, fallback: CalculatorSettings["ozonFastHandoverType"]): CalculatorSettings["ozonFastHandoverType"] {
  if (value === "under_12" || value === "sc_courier_under_12") return "under_12";
  if (value === "from_12_to_24" || value === "sc_courier_12_24" || value === "pvz_ppz_recommended_slot") {
    return "from_12_to_24";
  }
  if (value === "from_24_to_36") return "from_24_to_36";
  return fallback;
}

function mergeRecord<T extends Record<string, unknown>>(base: T, value: unknown): T {
  return {
    ...base,
    ...recordOrEmpty(value)
  };
}

function recordOrEmpty(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? withoutUndefined(value as Record<string, unknown>) : {};
}

function withoutUndefined<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter((entry) => entry[1] !== undefined)) as Partial<T>;
}
