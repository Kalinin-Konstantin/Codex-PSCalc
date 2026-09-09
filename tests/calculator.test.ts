import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  breakdownItemsForDisplay,
  calculateAllSchemes,
  calculateSkuMetrics,
  classifySkuDimensions,
  findBestResult,
  findOzonCommission,
  findWbCommission,
  flattenResults,
  money
} from "../src/lib/calculator.ts";
import { buildClientReportWorksheets, createClientReportXlsx } from "../src/lib/client-report.ts";
import { applyCommercialSettings, parseCommercialSettings } from "../src/lib/commercial-settings.ts";
import { buildApprovalEmail } from "../src/lib/email/approval-email.ts";
import { hydrateCalculatorSettings } from "../src/lib/saved-calculations.ts";
import { buildSkusFromImportRows } from "../src/lib/sku-import.ts";
import type { CalculatorSettings, SkuInput, TariffData } from "../src/lib/types.ts";

const readJson = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf-8"));

function flattenWorksheetValues(worksheet: ReturnType<typeof buildClientReportWorksheets>[number]): string {
  return worksheet.rows
    .flat()
    .map((cell) => {
      if (cell && typeof cell === "object" && "formula" in cell) return `=${cell.formula ?? ""}`;
      if (cell && typeof cell === "object" && "value" in cell) return String(cell.value ?? "");
      return String(cell ?? "");
    })
    .join("\n");
}

const wbSource = readJson("../src/data/generated/wildberries-commissions.json");
const ozonSource = readJson("../src/data/generated/ozon-commissions.json");
const routeCities = readJson("../src/data/generated/route-cities.json");

const tariffs: TariffData = {
  wildberriesCommissions: wbSource.entries,
  ozonCommissions: ozonSource.entries,
  warehouse: readJson("../src/data/generated/warehouse-tariffs.json"),
  middleMile: readJson("../src/data/generated/middle-mile-tariffs.json"),
  logistics: readJson("../src/data/generated/logistics-assumptions.json")
};
const cloneTariffs = (): TariffData => JSON.parse(JSON.stringify(tariffs));

const settings: CalculatorSettings = {
  originCity: "Воронеж",
  firstMileCity: "Москва",
  lastMileZone: "city",
  wbWarehouse: "Коледино",
  wbSupplyType: "box",
  localizationIndex: 1,
  ozonOriginCluster: "Москва, МО и Дальние регионы",
  ozonDeliveryCluster: "Москва, МО и Дальние регионы",
  storageDays: 30,
  fastHandover: false,
  wbFastHandoverType: "under_13",
  ozonFastHandoverType: "under_12",
  vatDisplayMode: "without_vat",
  presentationMode: "client",
  firstMileMarkupPercent: 0,
  warehouseMarkupPercent: 0,
  warehouseSupplyType: "mono_pallet",
  warehouseOperationGroups: {
    receiving: true,
    storage: true,
    fulfillment: true,
    shipping: true
  },
  warehouseOperationMarkupPercents: {
    receiving: 0,
    storage: 0,
    fulfillment: 0,
    shipping: 0
  },
  warehouseOperationRowMarkupPercents: {},
  warehouseReceivingMarkupPercents: {},
  warehouseStorageMarkupPercents: {
    "Хранение EUR паллет (800х1200 вес до 1000 кг), высота до 1,8 м": 0,
    "Хранение товара": 0,
    "Сортировка по артикулам, за штуку до 1 кг": 0,
    "Сортировка по артикулам до 5 кг": 0,
    "Сортировка по артикулам 5,01-10 кг": 0,
    "Сортировка по артикулам 10,01-25 кг": 0,
    "Сортировка по артикулам 25,01-50 кг": 0,
    "Сортировка по артикулам 50,01-70 кг": 0,
    "Сортировка по артикулам 70,01 -110 кг": 0
  },
  warehouseFulfillmentExtraOperations: {},
  middleMileFirstLiterMarkupPercent: 0,
  middleMileAdditionalLiterMarkupPercent: 0,
  middleMileOver190LiterMarkupPercent: 0,
  middleMileFrom351To1000MarkupPercent: 0,
  middleMileFrom1001MarkupPercent: 0,
  lastMileBaseMarkupPercent: 0,
  lastMileAdditionalKgMarkupPercent: 0
};

test("approval email uses branded HTML and a readable text fallback", () => {
  const email = buildApprovalEmail({
    appUrl: "https://calc.pimseller.ru",
    logoUrl: "https://calc.pimseller.ru/pim-seller-logo.png",
    recipientEmail: "manager@example.com"
  });

  assert.equal(email.subject, "Доступ к калькулятору PIM.Seller подтверждён");
  assert.match(email.html, /pim-seller-logo\.png/);
  assert.match(email.html, /manager@example\.com/);
  assert.match(email.html, /https:\/\/calc\.pimseller\.ru/);
  assert.match(email.html, /#083f38/);
  assert.match(email.html, /#6b2cff/);
  assert.match(email.text, /Ваша регистрация в PIM\.Seller подтверждена/);
});

const skus: SkuInput[] = [
  {
    id: "hanger",
    name: "Вешалки",
    price: 4050,
    wbCategory: "Мебель корпусная и мебель для хранения",
    wbSubject: "Вешалки настенные",
    ozonCategory: "Вешалки для одежды",
    ozonProductType: "Вешалка настенная",
    weightKg: 3.9,
    lengthCm: 107,
    widthCm: 8,
    heightCm: 49,
    itemsPerPallet: 30
  },
  {
    id: "cabinet",
    name: "Тумбочка",
    price: 4000,
    wbCategory: "Мебель корпусная и мебель для хранения",
    wbSubject: "Тумбы",
    ozonCategory: "Комоды, тумбы и туалетные столики",
    ozonProductType: "Тумба",
    weightKg: 13,
    lengthCm: 55,
    widthCm: 15,
    heightCm: 43,
    itemsPerPallet: 40
  },
  {
    id: "table",
    name: "Столик",
    price: 14500,
    wbCategory: "Мебель малых форм",
    wbSubject: "Столы журнальные",
    ozonCategory: "Столы",
    ozonProductType: "Стол обеденный",
    weightKg: 21.1,
    lengthCm: 105,
    widthCm: 11,
    heightCm: 105,
    itemsPerPallet: 16
  }
];

test("old saved calculation settings are hydrated with current calculator defaults", () => {
  const { wbFastHandoverType: _wbFastHandoverType, ...settingsWithoutWbInterval } = settings;
  const legacySettings = {
    ...settingsWithoutWbInterval,
    ozonFastHandoverType: "pvz_ppz_recommended_slot",
    warehouseOperationGroups: undefined,
    warehouseOperationMarkupPercents: undefined,
    warehouseOperationRowMarkupPercents: undefined,
    warehouseReceivingMarkupPercents: undefined,
    warehouseStorageMarkupPercents: undefined,
    warehouseFulfillmentExtraOperations: undefined
  };

  const hydrated = hydrateCalculatorSettings(settings, legacySettings);
  const result = calculateAllSchemes(skus[0], hydrated, tariffs);

  assert.deepEqual(hydrated.warehouseOperationGroups, settings.warehouseOperationGroups);
  assert.deepEqual(hydrated.warehouseOperationMarkupPercents, settings.warehouseOperationMarkupPercents);
  assert.deepEqual(hydrated.warehouseOperationRowMarkupPercents, settings.warehouseOperationRowMarkupPercents);
  assert.deepEqual(hydrated.warehouseFulfillmentExtraOperations, settings.warehouseFulfillmentExtraOperations);
  assert.equal(hydrated.wbFastHandoverType, "under_13");
  assert.equal(hydrated.ozonFastHandoverType, "from_12_to_24");
  assert.equal(result.wildberries.fbs.isComplete, true);
});

test("volume and volumetric weight match the Excel case formulas", () => {
  const metrics = calculateSkuMetrics(skus[0]);
  assert.equal(metrics.volumeLiters, 41.944);
  assert.equal(metrics.volumetricWeightKg, 8.3888);
  assert.equal(metrics.chargeableKg, 8.3888);
});

test("SKU dimension classes are calculated separately for WB and Ozon", () => {
  assert.deepEqual(classifySkuDimensions({ lengthCm: 50, widthCm: 40, heightCm: 30, weightKg: 12 }), {
    wildberries: "mgt",
    ozon: "standard"
  });
  assert.deepEqual(classifySkuDimensions({ lengthCm: 150, widthCm: 5, heightCm: 5, weightKg: 2 }), {
    wildberries: "kgt_plus",
    ozon: "kgt"
  });
  assert.deepEqual(classifySkuDimensions({ lengthCm: 105, widthCm: 11, heightCm: 105, weightKg: 21.1 }), {
    wildberries: "kgt_plus",
    ozon: "kgt"
  });
  assert.deepEqual(classifySkuDimensions({ lengthCm: 90, widthCm: 60, heightCm: 50, weightKg: 25 }), {
    wildberries: "sgt",
    ozon: "standard"
  });
});

test("commercial default settings affect only commercial fields for new calculations", () => {
  const next = applyCommercialSettings(settings, {
    firstMileMarkupPercent: 11,
    warehouseOperationMarkupPercents: { receiving: 12, storage: 13, fulfillment: 14, shipping: 15 },
    middleMileFirstLiterMarkupPercent: 21,
    lastMileBaseMarkupPercent: 31
  });

  assert.equal(next.originCity, settings.originCity);
  assert.equal(next.firstMileCity, settings.firstMileCity);
  assert.equal(next.vatDisplayMode, settings.vatDisplayMode);
  assert.equal(next.wbWarehouse, settings.wbWarehouse);
  assert.equal(next.firstMileMarkupPercent, 11);
  assert.equal(next.warehouseOperationMarkupPercents.receiving, 12);
  assert.equal(next.warehouseOperationMarkupPercents.storage, 13);
  assert.equal(next.middleMileFirstLiterMarkupPercent, 21);
  assert.equal(next.lastMileBaseMarkupPercent, 31);

  const parsed = parseCommercialSettings({
    firstMileMarkupPercent: "9.5",
    warehouseSupplyType: "boxes",
    warehouseOperationMarkupPercents: { receiving: "18", storage: "bad" },
    warehouseOperationGroups: { receiving: true, storage: false, unrelated: true }
  });

  assert.equal(parsed.firstMileMarkupPercent, 9.5);
  assert.equal(parsed.warehouseSupplyType, "boxes");
  assert.equal(parsed.warehouseOperationMarkupPercents.receiving, 18);
  assert.equal(parsed.warehouseOperationMarkupPercents.storage, 20);
  assert.equal(parsed.warehouseOperationGroups.receiving, true);
  assert.equal(parsed.warehouseOperationGroups.storage, false);
});

test("Supabase hardening migration keeps calculation seller ownership guard", () => {
  const migration = readFileSync(
    new URL("../supabase/migrations/202606220004_harden_calculation_seller_ownership.sql", import.meta.url),
    "utf-8"
  );

  assert.match(migration, /calculation_seller_matches_owner/);
  assert.match(migration, /calculations_seller_owner_guard/);
  assert.match(migration, /sellers\.owner_id = calculations\.owner_id/);
  assert.match(migration, /drop policy if exists "calculations_update_own_or_admin"/);
});

test("Supabase MVP migration allows users to delete own sellers and calculations", () => {
  const migration = readFileSync(
    new URL("../supabase/migrations/202606220002_sellers_calculations.sql", import.meta.url),
    "utf-8"
  );

  assert.match(migration, /sellers_delete_own_or_admin/);
  assert.match(migration, /calculations_delete_own_or_admin/);
  assert.match(migration, /for delete/);
});

test("Wildberries tariff snapshots are stored server-side with protected cron refresh", () => {
  const migration = readFileSync(
    new URL("../supabase/migrations/202606240001_marketplace_tariff_snapshots.sql", import.meta.url),
    "utf-8"
  );
  const route = readFileSync(new URL("../src/app/api/cron/wb-tariffs/route.ts", import.meta.url), "utf-8");
  const vercel = readFileSync(new URL("../vercel.json", import.meta.url), "utf-8");

  assert.match(migration, /create table if not exists public\.marketplace_tariff_snapshots/);
  assert.match(migration, /primary key \(marketplace, snapshot_date\)/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /marketplace_tariff_snapshots_select_approved/);
  assert.match(route, /CRON_SECRET/);
  assert.match(route, /WB_API_TOKEN/);
  assert.match(route, /marketplace_tariff_snapshots/);
  assert.match(vercel, /"path": "\/api\/cron\/wb-tariffs"/);
  assert.match(vercel, /"schedule": "0 5 \* \* \*"/);
});

test("MPStats proxy keeps API token server-side only", () => {
  const route = readFileSync(new URL("../src/app/api/mpstats/route.ts", import.meta.url), "utf-8");
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf-8");

  assert.match(route, /process\.env\.MPSTATS_TOKEN/);
  assert.match(route, /X-Mpstats-TOKEN/);
  assert.match(route, /canUseCalculator/);
  assert.match(route, /Invalid marketplace/);
  assert.match(route, /MPStats API request failed/);
  assert.doesNotMatch(route, /NEXT_PUBLIC_MPSTATS_TOKEN/);
  assert.doesNotMatch(route, /VITE_MPSTATS_TOKEN/);
  assert.match(readme, /MPSTATS_TOKEN/);
  assert.match(readme, /NEXT_PUBLIC_MPSTATS_TOKEN/);
  assert.match(readme, /VITE_MPSTATS_TOKEN/);
});

test("MPStats seller integration plan keeps MVP isolated and server-side", () => {
  const doc = readFileSync(new URL("../docs/mpstats-seller-integration.md", import.meta.url), "utf-8");

  assert.match(doc, /separate MPStats section/);
  assert.match(doc, /Калькулятор \| MPStats проверка селлера/);
  assert.match(doc, /`MPSTATS_TOKEN` only in server environment/);
  assert.match(doc, /Never call `https:\/\/mpstats\.io` from browser code/);
  assert.match(doc, /No cron, scheduled auto-refresh, or user-facing `Обновить данные` button/);
  assert.match(doc, /Ozon geography is intentionally displayed as sales geography/);
  assert.match(doc, /POST seller\/price_segmentation/);
  assert.match(doc, /POST seller\/niches/);
});

test("commission lookups use marketplace source files", () => {
  const wb = findWbCommission(skus[0], tariffs.wildberriesCommissions);
  assert.ok(wb);
  assert.ok(wb.fbo > 0);
  assert.ok(wb.fbs > wb.fbo);

  const ozon = findOzonCommission(skus[0], "fbo", tariffs.ozonCommissions);
  assert.ok(ozon != null);
  assert.ok(ozon > 0);
});

test("wildberries commission columns are mapped to FBO/FBS/DBS schemes", () => {
  assert.equal(wbSource.source, "commission-3.xlsx");
  assert.equal(wbSource.columnMapping.fbo, "Склад WB (FBW), %");
  assert.equal(wbSource.columnMapping.fbs, "Маркетплейс (FBS), %");
  assert.equal(wbSource.columnMapping.dbs, "Витрина (DBS)/Деливери WB (DBW), %");

  const first = tariffs.wildberriesCommissions.find((entry) => entry.subject === "Вешалки настенные");
  assert.ok(first);
  assert.deepEqual(first.commission, { fbo: 0.355, fbs: 0.4, dbs: 0.45 });
});

test("wildberries kitchen mixer uses selected category subject and mapped scheme columns", () => {
  const mixer = findWbCommission(
    { wbCategory: "Техника для кухни", wbSubject: "Миксеры" },
    tariffs.wildberriesCommissions
  );
  const lowercaseMixer = findWbCommission(
    { wbCategory: "техника для кухни", wbSubject: "миксеры" },
    tariffs.wildberriesCommissions
  );

  assert.deepEqual(mixer, { fbo: 0.31, fbs: 0.355, dbs: 0.35 });
  assert.deepEqual(lowercaseMixer, mixer);
});

test("wildberries category without subject does not fall back to the first category commission", () => {
  const categoryOnlySku: SkuInput = {
    ...skus[0],
    id: "wb-category-only",
    wbCategory: "Сантехника",
    wbSubject: ""
  };

  assert.equal(findWbCommission(categoryOnlySku, tariffs.wildberriesCommissions), null);

  const result = calculateAllSchemes(categoryOnlySku, settings, tariffs).wildberries.fbo;
  assert.equal(result.isComplete, false);
  assert.equal(result.breakdown.find((item) => item.key === "commission")?.amountRub, 0);
  assert.ok(result.warnings.some((warning) => warning.includes("Не найдена комиссия WB")));
});

test("ozon commission columns and price bands are mapped to scheme rates with RFBS as DBS", () => {
  assert.equal(ozonSource.source, "Таблица_категорий_для_расчёта_вознаграждения_28082026-3_1787574038.xlsx");
  assert.equal(ozonSource.effectiveFrom, "2026-08-28");
  assert.equal(ozonSource.columnMapping.mainCategory, "Основная категория");
  assert.equal(ozonSource.columnMapping.fboColumns, "D:F");
  assert.equal(ozonSource.columnMapping.fbsColumns, "J:L");
  assert.equal(ozonSource.columnMapping.dbsUsesRfbsColumns, "M:M");
  assert.equal(ozonSource.columnMapping.rfbsMotorcycleOver500kIgnored, "N:N");

  const sample = tariffs.ozonCommissions.find((entry) => entry.productType === "3D-очки");
  assert.ok(sample);
  assert.equal(sample.mainCategory, "Электроника");
  assert.equal(sample.effectiveFrom, "2026-08-28");
  assert.equal(sample.commissionSource, "Таблица_категорий_для_расчёта_вознаграждения_28082026-3_1787574038.xlsx");
  assert.equal(sample.commissionBands.fbo.to100, 0.17);
  assert.equal(sample.commissionBands.fbo.over10000, 0.47);
  assert.equal(sample.commissionBands.fbs["300to1500"], 0.47);
  assert.equal(sample.commissionBands.dbs["1500to5000"], 0.47);

  assert.equal(
    findOzonCommission({ price: 99, ozonProductType: "3D-очки", ozonCategory: "VR-устройства и аксессуары" }, "fbo", tariffs.ozonCommissions),
    0.17
  );
  assert.equal(
    findOzonCommission({ price: 5000, ozonProductType: "3D-очки", ozonCategory: "VR-устройства и аксессуары" }, "fbs", tariffs.ozonCommissions),
    0.47
  );
  assert.equal(
    findOzonCommission({ price: 5001, ozonProductType: "3D-очки", ozonCategory: "VR-устройства и аксессуары" }, "dbs", tariffs.ozonCommissions),
    0.47
  );
});

test("ozon mixer commission uses selected product type category and SKU price band", () => {
  const mixer = {
    ozonCategory: "Миксеры, блендеры, измельчители",
    ozonProductType: "Миксер кухонный"
  };

  assert.deepEqual(
    tariffs.ozonCommissions
      .filter((entry) => entry.category === mixer.ozonCategory)
      .map((entry) => entry.productType)
      .filter((type) => type.includes("Миксер")),
    ["Миксер кухонный"]
  );
  assert.equal(findOzonCommission({ ...mixer, price: 4000 }, "fbo", tariffs.ozonCommissions), 0.51);
  assert.equal(
    findOzonCommission({ ozonCategory: "миксеры, блендеры, измельчители", ozonProductType: "миксер кухонный", price: 4000 }, "fbo", tariffs.ozonCommissions),
    0.51
  );
  assert.equal(findOzonCommission({ ...mixer, price: 9000 }, "fbo", tariffs.ozonCommissions), 0.51);
  assert.equal(findOzonCommission({ ...mixer, price: 12000 }, "fbo", tariffs.ozonCommissions), 0.51);
  assert.equal(findOzonCommission({ ...mixer, price: 9000 }, "fbs", tariffs.ozonCommissions), 0.51);
  assert.equal(findOzonCommission({ ...mixer, price: 9000 }, "dbs", tariffs.ozonCommissions), 0.51);
});

test("ozon category without product type does not fall back to a category commission", () => {
  assert.equal(
    findOzonCommission({ price: 15034, ozonCategory: "Миксеры, блендеры, измельчители", ozonProductType: "" }, "fbo", tariffs.ozonCommissions),
    null
  );
});

test("SKU Excel import rows restore marketplace categories from subject and product type", () => {
  const result = buildSkusFromImportRows(
    [
      {
        "Наименование": "Планетарный миксер",
        "Цена с НДС": 15034,
        "WB пердмет": "миксеры",
        "Тип товара Ozon": "миксер кухонный",
        "вес": 9.42,
        "длина": 30.8,
        "высота": 60,
        "ширина": 39.6,
        "штук на паллете": 30
      }
    ],
    tariffs
  );

  assert.deepEqual(result.warnings, []);
  assert.equal(result.skus.length, 1);
  assert.equal(result.skus[0].price, 15034);
  assert.equal(result.skus[0].wbCategory, "Техника для кухни");
  assert.equal(result.skus[0].wbSubject, "Миксеры");
  assert.equal(result.skus[0].ozonCategory, "Миксеры, блендеры, измельчители");
  assert.equal(result.skus[0].ozonProductType, "Миксер кухонный");
});

test("SKU Excel import auto-corrects a single close marketplace typo with a warning", () => {
  const result = buildSkusFromImportRows(
    [
      {
        "Наименование": "Планетарный миксер",
        "Цена с НДС": 15034,
        "WB пердмет": "Миксеры",
        "WB категория": "техника для кухнм",
        "Тип товара Ozon": "миксер кухоный",
        "вес": 9.42,
        "длина": 30.8,
        "высота": 60,
        "ширина": 39.6,
        "штук на паллете": 30
      }
    ],
    tariffs
  );

  assert.equal(result.skus.length, 1);
  assert.equal(result.skus[0].wbCategory, "Техника для кухни");
  assert.equal(result.skus[0].wbSubject, "Миксеры");
  assert.equal(result.skus[0].ozonProductType, "Миксер кухонный");
  assert.ok(result.warnings.some((warning) => warning.includes('WB категория "техника для кухнм" заменено на "Техника для кухни"')));
  assert.ok(result.warnings.some((warning) => warning.includes('Ozon тип товара "миксер кухоный" заменено на "Миксер кухонный"')));
});

test("SKU Excel import keeps ambiguous close marketplace values as draft rows", () => {
  const ambiguousTariffs: TariffData = {
    ...tariffs,
    wildberriesCommissions: [
      { category: "Категория 1", subject: "Миксер", commission: { fbo: 0.1, fbs: 0.1, dbs: 0.1 } },
      { category: "Категория 2", subject: "Миксеры", commission: { fbo: 0.1, fbs: 0.1, dbs: 0.1 } }
    ]
  };
  const result = buildSkusFromImportRows(
    [
      {
        "Наименование": "Планетарный миксер",
        "Цена с НДС": 15034,
        "WB предмет": "Миксерл",
        "Тип товара Ozon": "Миксер кухонный",
        "вес": 9.42,
        "длина": 30.8,
        "высота": 60,
        "ширина": 39.6,
        "штук на паллете": 30
      }
    ],
    ambiguousTariffs
  );

  assert.equal(result.skus.length, 1);
  assert.equal(result.skus[0].wbSubject, "Миксерл");
  assert.equal(result.skus[0].wbCategory, "");
  assert.ok(result.warnings.some((warning) => warning.includes('Не найдено "Миксерл"')));
  assert.ok(result.warnings.some((warning) => warning.includes("Возможно: Миксер, Миксеры")));
});

test("SKU Excel import suggests partial marketplace matches without auto-correcting them", () => {
  const result = buildSkusFromImportRows(
    [
      {
        "Наименование": "Сушка",
        "Цена с НДС": 4200,
        "WB предмет": "для овощей",
        "Тип товара Ozon": "Миксер кухонный",
        "вес": 9.42,
        "длина": 30.8,
        "высота": 60,
        "ширина": 39.6,
        "штук на паллете": 30
      }
    ],
    tariffs
  );

  assert.equal(result.skus.length, 1);
  assert.equal(result.skus[0].wbSubject, "для овощей");
  assert.equal(result.skus[0].wbCategory, "");
  assert.ok(result.warnings.some((warning) => warning.includes('Не найдено "для овощей"')));
  assert.ok(result.warnings.some((warning) => warning.includes("Возможно: Сушки для овощей")));
});

test("client Excel report contains summary, formulas and no internal margin fields", () => {
  const worksheets = buildClientReportWorksheets([skus[0]], { ...settings, presentationMode: "internal" }, tariffs);
  assert.deepEqual(
    worksheets.map((sheet) => sheet.name),
    ["Итоги", "Детализация", "Исходные данные", "Применённые тарифы"]
  );

  const summaryText = flattenWorksheetValues(worksheets[0]);
  const detailText = flattenWorksheetValues(worksheets[1]);
  const tariffText = flattenWorksheetValues(worksheets[3]);
  const summarySkuRow = worksheets[0].rows[4];
  const highlightedBestTariffs = summarySkuRow.filter((cell) => cell && typeof cell === "object" && "style" in cell && cell.style === 6);

  assert.match(summaryText, /Лучший WB/);
  assert.match(summaryText, /Лучший Ozon/);
  assert.equal(highlightedBestTariffs.length, 2);
  assert.match(summaryText, /='Детализация'!E\d+/);
  assert.match(detailText, /WB\nFBO\nПервая миля\n/);
  assert.doesNotMatch(detailText, /Первая миля \(справочно\)/);
  assert.match(detailText, /=IFERROR\(E\d+\/\d+(?:\.\d+)?,0\)/);
  assert.match(detailText, /=SUM\(E\d+(,E\d+)+\)/);
  assert.match(detailText, /Операции PIM\.Seller/);
  assert.match(tariffText, /Объём 41,94 л: 1-й литр = 17,39 ₽; 2-190 л: 40,94 л × 2,83 ₽\/л = 115,87 ₽/);
  assert.match(tariffText, /Итого: 133,26 ₽ без НДС/);
  assert.doesNotMatch(`${summaryText}\n${detailText}\n${tariffText}`, /маржа|себестоимость/i);

  const xlsx = createClientReportXlsx([skus[0]], settings, tariffs);
  assert.equal(xlsx[0], 0x50);
  assert.equal(xlsx[1], 0x4b);
  assert.ok(xlsx.length > 1000);
});

test("ozon commission lookup avoids charity duplicates for regular furniture SKUs", () => {
  const cabinet = calculateAllSchemes(skus[1], settings, tariffs);
  const table = calculateAllSchemes(skus[2], settings, tariffs);
  const cabinetFbsCommission = cabinet.ozon.fbs.breakdown.find((item) => item.key === "commission");
  const cabinetDbsCommission = cabinet.ozon.dbs.breakdown.find((item) => item.key === "commission");
  const tableFbsCommission = table.ozon.fbs.breakdown.find((item) => item.key === "commission");
  const tableDbsCommission = table.ozon.dbs.breakdown.find((item) => item.key === "commission");

  assert.equal(cabinetFbsCommission?.label, "Комиссия маркетплейса 51%");
  assert.equal(cabinetDbsCommission?.label, "Комиссия маркетплейса 51%");
  assert.equal(tableFbsCommission?.label, "Комиссия маркетплейса 51%");
  assert.equal(tableDbsCommission?.label, "Комиссия маркетплейса 51%");
});

test("missing marketplace commission creates an incomplete scheme instead of a silent fallback", () => {
  const unknownSku: SkuInput = {
    ...skus[0],
    id: "unknown",
    wbCategory: "Неизвестная категория WB",
    wbSubject: "Неизвестный предмет WB",
    ozonCategory: "Неизвестная категория Ozon",
    ozonProductType: "Неизвестный тип Ozon"
  };

  assert.equal(findWbCommission(unknownSku, tariffs.wildberriesCommissions), null);
  assert.equal(findOzonCommission(unknownSku, "fbo", tariffs.ozonCommissions), null);

  const result = calculateAllSchemes(unknownSku, settings, tariffs);
  for (const scheme of flattenResults(result)) {
    assert.equal(scheme.isComplete, false);
    assert.ok(scheme.warnings.some((warning) => warning.includes("Не найдена комиссия")));
    assert.equal(scheme.breakdown.find((item) => item.key === "commission")?.amountRub, 0);
  }
});

test("first mile uses PEK route totals divided by SKU items per pallet", () => {
  const firstMile = tariffs.logistics.firstMile;

  assert.equal(firstMile.source, "Google Sheets: Тарифы первой мили PIM.Seller, лист gid=1385583318");
  assert.equal(firstMile.formula, "rubPerUnit = routeRubPerPallet(originCity, destinationCity) / itemsPerPallet");
  assert.equal(firstMile.officialPekWorkbook?.source, "https://docs.google.com/spreadsheets/d/1mGJF_6WYtcsCIcM6vVu5af9SeH2A6qq5/edit?gid=1385583318#gid=1385583318");
  assert.equal(firstMile.officialPekWorkbook?.controlRow, "row 12: ИТОГО (за 1 паллет), generated for each origin city from C2 route formulas");
  assert.equal(firstMile.officialPekWorkbook?.conversionDecision, "approved: route rubPerPallet / itemsPerPallet");

  const rateByCity = Object.fromEntries(firstMile.cities.map((city) => [city.city, city.rubPerPallet]));
  const routeByKey = Object.fromEntries(firstMile.routes?.map((route) => [`${route.originCity}->${route.destinationCity}`, route.rubPerPallet]) ?? []);
  assert.deepEqual(
    {
      "Москва": rateByCity["Москва"],
      "Краснодар": rateByCity["Краснодар"],
      "Казань": rateByCity["Казань"],
      "Хабаровск": rateByCity["Хабаровск"]
    },
    {
      "Москва": 1675,
      "Краснодар": 15472,
      "Казань": 13582,
      "Хабаровск": 34624
    }
  );
  assert.equal(routeByKey["Москва->Москва"], 1675);
  assert.equal(routeByKey["Воронеж->Москва"], 9997);
  assert.equal(routeByKey["Воронеж->Казань"], 14092);

  const result = calculateAllSchemes(skus[0], settings, tariffs);
  assert.equal(
    result.wildberries.fbo.breakdown.find((item) => item.key === "firstMile")?.amountRub,
    333.23
  );

  const moscowToMoscowRoute = calculateAllSchemes(skus[0], { ...settings, originCity: "Москва", firstMileCity: "Москва" }, tariffs);
  assert.equal(
    moscowToMoscowRoute.wildberries.fbo.breakdown.find((item) => item.key === "firstMile")?.amountRub,
    55.83
  );
});

test("route city suggestions are generated from the PEK Google Sheet", () => {
  assert.equal(routeCities.originCitiesSource, "Калькулятор!C2 data validation -> Лист3!A3:A243");
  assert.equal(routeCities.originCities.length, 241);
  assert.ok(routeCities.originCities.includes("Воронеж"));
  assert.ok(routeCities.originCities.includes("Москва"));
  assert.deepEqual(routeCities.destinationCities, [
    "Москва",
    "Краснодар",
    "Казань",
    "Красноярск",
    "Самара",
    "Нижний Новгород",
    "Санкт-Петербург",
    "Екатеринбург",
    "Новосибирск",
    "Уссурийск",
    "Хабаровск"
  ]);
});

test("warehouse operations use selected DOCX tariff rows", () => {
  const selected = tariffs.warehouse.selected;

  assert.equal(tariffs.warehouse.selectedMapping?.receivingPallet, "Механизированная выгрузка/отгрузка паллеты");
  assert.equal(selected.receivingPallet, 222.3);
  assert.equal(selected.storagePalletHeight180, 35.82);
  assert.equal(selected.outboundUpTo5Kg, 16.65);
  assert.equal(selected.outbound5To10Kg, 18.45);
  assert.equal(selected.outbound10To25Kg, 29.25);
  assert.equal(selected.outbound25To50Kg, 60.03);
  assert.equal(selected.labeling, 8.73);
});

test("warehouse operations are calculated per item from DOCX rates and actual weight", () => {
  const result = calculateAllSchemes(skus[0], settings, tariffs).wildberries.fbs;
  const part = (key: string) => result.breakdown.find((item) => item.key === key)?.amountRub;
  const metrics = calculateSkuMetrics(skus[0]);

  assert.equal(skus[0].weightKg, 3.9);
  assert.equal(metrics.volumetricWeightKg, 8.3888);

  assert.equal(part("pimReceiving"), 7.41);
  assert.equal(part("pimStorage"), 35.82);
  assert.equal(part("pimFulfillment"), 16.65);
  assert.equal(part("pimLabeling"), 8.73);
  assert.equal(part("pimShipping"), 13.14);
});

test("middle mile uses current DOCX tier interpretation by SKU liters", () => {
  const middleMileForLiters = (liters: number) => {
    const sku: SkuInput = {
      ...skus[0],
      id: `liters-${liters}`,
      lengthCm: liters,
      widthCm: 10,
      heightCm: 100
    };
    const result = calculateAllSchemes(sku, settings, tariffs).wildberries.fbs;
    return result.breakdown.find((item) => item.key === "middleMile")?.amountRub;
  };

  assert.equal(tariffs.middleMile.tiers[0].name, "Доставка до 1 литра");
  assert.equal(tariffs.middleMile.tiers[0].priceRub, 17.39);
  assert.equal(middleMileForLiters(1), 17.39);
  assert.equal(middleMileForLiters(190), 552.26);
  assert.equal(middleMileForLiters(191), 555.52);
  assert.equal(middleMileForLiters(350), 1073.86);
  assert.equal(middleMileForLiters(351), 2826.09);
  assert.equal(middleMileForLiters(1001), 5434.78);
});

test("PIM last mile uses selected first mile city, zone and chargeable weight", () => {
  const cityResult = calculateAllSchemes(skus[0], { ...settings, firstMileCity: "Москва", lastMileZone: "city" }, tariffs).wildberries.dbs;
  const regionResult = calculateAllSchemes(skus[0], { ...settings, firstMileCity: "Москва", lastMileZone: "region" }, tariffs).wildberries.dbs;
  const missingResult = calculateAllSchemes(skus[0], { ...settings, firstMileCity: "Хабаровск", lastMileZone: "region" }, tariffs).wildberries.dbs;
  const part = (result: typeof cityResult, key: string) => result.breakdown.find((item) => item.key === key)?.amountRub;
  const lastMileNote = cityResult.breakdown.find((item) => item.key === "lastMile")?.calculationNote ?? "";

  assert.equal(tariffs.logistics.pimLastMile.weightRule, "chargeableKg = max(actualKg, volumetricKg)");
  assert.equal(part(cityResult, "lastMile"), 434.37);
  assert.match(lastMileNote, /до 3 кг = 349,5 ₽/);
  assert.match(lastMileNote, /расчётный вес 8,39 кг/);
  assert.match(lastMileNote, /сверх лимита 5,39 кг × 15,75 ₽\/кг = 84,87 ₽/);
  assert.match(lastMileNote, /Итого: 434,37 ₽ без НДС/);
  assert.equal(part(regionResult, "lastMile"), 650.15);
  assert.equal(missingResult.isComplete, false);
  assert.ok(missingResult.warnings.some((warning) => warning.includes("Не найден тариф последней мили")));
});

test("VAT display mode keeps marketplace gross tariffs and adds VAT to PIM tariffs", () => {
  const withoutVat = calculateAllSchemes(skus[0], settings, tariffs).wildberries.fbs;
  const withVat = calculateAllSchemes(skus[0], { ...settings, vatDisplayMode: "with_vat" }, tariffs).wildberries.fbs;
  const part = (result: typeof withoutVat, key: string) => result.breakdown.find((item) => item.key === key);

  assert.equal(withoutVat.vatDisplayMode, "without_vat");
  assert.equal(withVat.vatDisplayMode, "with_vat");
  assert.equal(withoutVat.priceBasisRub, 3319.67);
  assert.equal(withVat.priceBasisRub, 4050);

  assert.equal(part(withoutVat, "commission")?.amountRub, 1327.87);
  assert.equal(part(withVat, "commission")?.amountRub, 1620);
  assert.equal(part(withoutVat, "commission")?.label, "Комиссия маркетплейса 40%");
  assert.equal(part(withoutVat, "commission")?.vatNote, "без НДС");
  assert.equal(part(withVat, "commission")?.vatNote, "с НДС");

  assert.equal(part(withoutVat, "pimStorage")?.amountRub, 35.82);
  assert.equal(part(withVat, "pimStorage")?.amountRub, 43.7);
  assert.equal(part(withoutVat, "pimStorage")?.vatNote, "без НДС");
  assert.equal(part(withVat, "pimStorage")?.vatNote, "с НДС");
  assert.ok(withoutVat.breakdown.every((item) => item.vatNote === "без НДС"));
  assert.ok(withVat.breakdown.every((item) => item.vatNote === "с НДС"));
});

test("PIM commercial markups apply before VAT and stay hidden in client mode", () => {
  const markedSettings: CalculatorSettings = {
    ...settings,
    firstMileMarkupPercent: 10,
    warehouseMarkupPercent: 20,
    warehouseOperationMarkupPercents: {
      receiving: 20,
      storage: 20,
      fulfillment: 20,
      shipping: 20
    },
    middleMileFirstLiterMarkupPercent: 30,
    middleMileAdditionalLiterMarkupPercent: 30,
    middleMileOver190LiterMarkupPercent: 0,
    middleMileFrom351To1000MarkupPercent: 0,
    middleMileFrom1001MarkupPercent: 0,
    lastMileBaseMarkupPercent: 40,
    lastMileAdditionalKgMarkupPercent: 40
  };
  const fbs = calculateAllSchemes(skus[0], markedSettings, tariffs).wildberries.fbs;
  const fbo = calculateAllSchemes(skus[0], markedSettings, tariffs).wildberries.fbo;
  const dbs = calculateAllSchemes(skus[0], markedSettings, tariffs).wildberries.dbs;
  const withVat = calculateAllSchemes(skus[0], { ...markedSettings, vatDisplayMode: "with_vat" }, tariffs).wildberries.dbs;
  const internal = calculateAllSchemes(skus[0], { ...markedSettings, presentationMode: "internal" }, tariffs).wildberries.dbs;
  const part = (result: typeof fbs, key: string) => result.breakdown.find((item) => item.key === key);

  assert.equal(part(fbs, "firstMile")?.amountRub, 366.56);
  assert.equal(part(fbo, "firstMile")?.amountRub, 366.56);
  assert.equal(part(fbo, "firstMile")?.isReferenceOnly, undefined);
  assert.equal(part(fbo, "firstMile")?.pimProfitCenter, "firstMile");
  assert.equal(part(fbo, "firstMile")?.pimProfitWithoutVatRub, 33.32);
  assert.equal(part(fbo, "firstMile")?.pimProfitWithVatRub, 40.65);
  assert.equal(
    fbo.totalRub,
    Math.round(fbo.breakdown.filter((item) => !item.isReferenceOnly).reduce((sum, item) => sum + item.amountRub, 0) * 100) / 100
  );
  assert.equal(part(fbs, "pimReceiving")?.amountRub, 8.89);
  assert.equal(part(fbs, "pimStorage")?.amountRub, 42.98);
  assert.equal(part(fbs, "pimFulfillment")?.amountRub, 19.98);
  assert.equal(part(fbs, "pimLabeling")?.amountRub, 10.48);
  assert.equal(part(fbs, "middleMile")?.amountRub, 173.24);
  assert.match(part(fbs, "middleMile")?.calculationNote ?? "", /Объём 41,94 л/);
  assert.match(part(fbs, "middleMile")?.calculationNote ?? "", /1-й литр = 22,61 ₽/);
  assert.match(part(fbs, "middleMile")?.calculationNote ?? "", /2-190 л: 40,94 л × 3,68 ₽\/л = 150,63 ₽/);
  assert.match(part(fbs, "middleMile")?.calculationNote ?? "", /Итого: 173,24 ₽ без НДС/);
  assert.doesNotMatch(part(fbs, "middleMile")?.calculationNote ?? "", /Коммерческие условия учтены/);
  assert.equal(part(dbs, "lastMile")?.amountRub, 608.12);
  assert.equal(part(withVat, "lastMile")?.amountRub, 741.91);
  assert.match(part(dbs, "lastMile")?.calculationNote ?? "", /до 3 кг = 489,3 ₽/);
  assert.match(part(dbs, "lastMile")?.calculationNote ?? "", /сверх лимита 5,39 кг × 22,05 ₽\/кг = 118,82 ₽/);
  assert.match(part(dbs, "lastMile")?.calculationNote ?? "", /Итого: 608,12 ₽ без НДС/);
  assert.doesNotMatch(part(dbs, "lastMile")?.calculationNote ?? "", /Коммерческие условия учтены/);
  assert.equal(part(fbs, "commission")?.amountRub, 1327.87);
  assert.equal(part(fbs, "firstMile")?.internalNote, undefined);
  assert.equal(part(fbs, "firstMile")?.pimProfitCenter, "firstMile");
  assert.equal(part(fbs, "firstMile")?.pimProfitWithoutVatRub, 33.32);
  assert.equal(part(fbs, "firstMile")?.pimProfitWithVatRub, 40.65);
  assert.equal(part(fbs, "pimReceiving")?.pimProfitCenter, "warehouse");
  assert.equal(part(fbs, "pimReceiving")?.pimProfitWithoutVatRub, 1.48);
  assert.equal(part(fbs, "pimReceiving")?.pimProfitWithVatRub, 1.81);
  assert.equal(part(fbs, "middleMile")?.pimProfitCenter, "middleMile");
  assert.equal(part(fbs, "middleMile")?.pimProfitWithoutVatRub, 39.98);
  assert.equal(part(fbs, "middleMile")?.pimProfitWithVatRub, 48.77);
  assert.equal(part(dbs, "lastMile")?.pimProfitCenter, "lastMile");
  assert.equal(part(dbs, "lastMile")?.pimProfitWithoutVatRub, 173.75);
  assert.equal(part(dbs, "lastMile")?.pimProfitWithVatRub, 211.97);
  assert.ok(part(internal, "firstMile")?.internalNote?.includes("наценка 10%"));
  assert.ok(part(internal, "lastMile")?.internalNote?.includes("до 3 кг 40%"));
  assert.ok(part(internal, "lastMile")?.internalNote?.includes("сверх 3 кг 40%"));
});

test("warehouse operation groups control included costs and group markups", () => {
  const customSettings: CalculatorSettings = {
    ...settings,
    warehouseOperationGroups: {
      receiving: false,
      storage: true,
      fulfillment: true,
      shipping: true
    },
    warehouseOperationMarkupPercents: {
      receiving: 20,
      storage: 50,
      fulfillment: 10,
      shipping: 0
    },
  };
  const fbs = calculateAllSchemes(skus[0], customSettings, tariffs).wildberries.fbs;
  const part = (key: string) => fbs.breakdown.find((item) => item.key === key);

  assert.equal(part("pimReceiving"), undefined);
  assert.equal(part("pimStorage")?.amountRub, 53.73);
  assert.equal(part("pimStorage")?.pimProfitWithoutVatRub, 17.91);
  assert.equal(part("pimFulfillment")?.amountRub, 18.31);
  assert.equal(part("pimFulfillment")?.pimProfitWithoutVatRub, 1.67);
  assert.equal(part("pimLabeling")?.amountRub, 9.6);
  assert.equal(part("pimLabeling")?.pimProfitWithoutVatRub, 0.87);
});

test("warehouse receiving switches between pallet and box supply types", () => {
  const receivingPart = (warehouseSupplyType: CalculatorSettings["warehouseSupplyType"]) =>
    calculateAllSchemes(skus[0], { ...settings, warehouseSupplyType }, tariffs).wildberries.fbs.breakdown.find((item) => item.key === "pimReceiving");

  const monoPallet = receivingPart("mono_pallet");
  const mixPallet = receivingPart("mix_pallet");
  const boxes = receivingPart("boxes");
  const legacyBox = calculateAllSchemes(skus[0], { ...settings, warehouseSupplyType: "box" as CalculatorSettings["warehouseSupplyType"] }, tariffs).wildberries.fbs.breakdown;

  assert.equal(monoPallet?.amountRub, 7.41);
  assert.equal(monoPallet?.label, "Приёмка на склад PIM.Seller (монопаллета)");
  assert.equal(mixPallet?.amountRub, 7.41);
  assert.ok(mixPallet?.calculationNote?.includes("считается по тому же принципу, что и монопаллета"));
  assert.equal(boxes?.amountRub, 13.14);
  assert.equal(boxes?.label, "Приёмка на склад PIM.Seller (короба)");
  assert.ok(boxes?.calculationNote?.includes("Ручная выгрузка до 5 кг"));
  assert.equal(legacyBox.find((item) => item.key === "pimReceiving")?.amountRub, boxes?.amountRub);
  assert.equal(legacyBox.find((item) => item.key === "pimReceiving")?.label, boxes?.label);
});

test("warehouse storage switches between pallet and liter storage by supply type", () => {
  const fbsPart = (warehouseSupplyType: CalculatorSettings["warehouseSupplyType"], key: string) =>
    calculateAllSchemes(skus[0], { ...settings, warehouseSupplyType }, tariffs).wildberries.fbs.breakdown.find((item) => item.key === key);

  const monoStorage = fbsPart("mono_pallet", "pimStorage");
  const mixSorting = fbsPart("mix_pallet", "pimStorageSorting");
  const mixStorage = fbsPart("mix_pallet", "pimStorage");
  const boxSorting = fbsPart("boxes", "pimStorageSorting");
  const boxStorage = fbsPart("boxes", "pimStorage");

  assert.equal(monoStorage?.amountRub, 35.82);
  assert.equal(monoStorage?.label, "Хранение PIM.Seller (паллеты)");
  assert.equal(monoStorage?.calculationNote, "35,82 ₽/паллетоместо/сутки × 30 дн. / 30 SKU.");

  assert.equal(mixSorting?.amountRub, 18.45);
  assert.equal(mixSorting?.label, "Сортировка по артикулам PIM.Seller");
  assert.ok(mixSorting?.calculationNote?.includes("перед литровым хранением"));
  assert.equal(mixStorage?.amountRub, 88.08);
  assert.equal(mixStorage?.label, "Хранение PIM.Seller (литры)");
  assert.equal(mixStorage?.calculationNote, "41,94 л × 30 дн. × 0,07 ₽/л/сутки.");

  assert.equal(boxSorting?.amountRub, 18.45);
  assert.equal(boxStorage?.amountRub, 88.08);
});

test("warehouse storage uses per-operation row markups", () => {
  const part = (warehouseSupplyType: CalculatorSettings["warehouseSupplyType"], key: string) =>
    calculateAllSchemes(
      skus[0],
      {
        ...settings,
        warehouseSupplyType,
        warehouseOperationMarkupPercents: {
          ...settings.warehouseOperationMarkupPercents,
          storage: 0
        },
        warehouseOperationRowMarkupPercents: {
          "Хранение EUR паллет (800х1200 вес до 1000 кг), высота до 1,8 м": 20,
          "Сортировка по артикулам до 5 кг": 20,
          "Хранение товара": 30
        }
      },
      tariffs
    ).wildberries.fbs.breakdown.find((item) => item.key === key);

  const monoStorage = part("mono_pallet", "pimStorage");
  const mixSorting = part("mix_pallet", "pimStorageSorting");
  const mixStorage = part("mix_pallet", "pimStorage");

  assert.equal(monoStorage?.amountRub, 42.98);
  assert.equal(monoStorage?.pimProfitWithoutVatRub, 7.16);
  assert.ok(monoStorage?.internalNote === undefined);

  assert.equal(mixSorting?.amountRub, 22.14);
  assert.equal(mixSorting?.pimProfitWithoutVatRub, 3.69);
  assert.equal(mixStorage?.amountRub, 114.51);
  assert.equal(mixStorage?.pimProfitWithoutVatRub, 26.42);
});

test("warehouse fulfillment extras are optional and included only after selection", () => {
  const defaultFbs = calculateAllSchemes(skus[0], settings, tariffs).wildberries.fbs;
  assert.equal(defaultFbs.breakdown.find((item) => item.key.startsWith("pimFulfillmentExtra:")), undefined);

  const selectedFbs = calculateAllSchemes(
    skus[0],
    {
      ...settings,
      warehouseFulfillmentExtraOperations: {
        "Упаковка в пакет с клеевым клапаном::17.97": true,
        "Сканирование ЧЗ::4.95": true
      }
    },
    tariffs
  ).wildberries.fbs;

  const valveBag = selectedFbs.breakdown.find((item) => item.key === "pimFulfillmentExtra:Упаковка в пакет с клеевым клапаном::17.97");
  const honestSignScan = selectedFbs.breakdown.find((item) => item.key === "pimFulfillmentExtra:Сканирование ЧЗ::4.95");

  assert.equal(valveBag?.amountRub, 17.97);
  assert.equal(valveBag?.label, "Упаковка в пакет с клапаном");
  assert.equal(honestSignScan?.amountRub, 4.95);
});

test("volume-banded fulfillment extras apply only to matching SKU volumes", () => {
  const smallBubbleWrapKey = "Упаковка в пузырчатую пленку объем < 2 литров::29.7";
  const largeBubbleWrapKey = "Упаковка в пузырчатую пленку, объем > 2-х литров < 5 литров::35.55";
  const smallShrinkWrapKey = "Упаковка в термоусадочную пленку объем < 2 литров::17.97";
  const largeShrinkWrapKey = "Упаковка в термоусадочную пленку, объем > 2-х литров < 5 литров::23.37";
  const largeFbs = calculateAllSchemes(
    skus[0],
    {
      ...settings,
      warehouseFulfillmentExtraOperations: {
        [smallBubbleWrapKey]: true,
        [largeBubbleWrapKey]: true,
        [smallShrinkWrapKey]: true,
        [largeShrinkWrapKey]: true
      }
    },
    tariffs
  ).wildberries.fbs;
  const smallSku: SkuInput = {
    ...skus[0],
    id: "small-bubble-wrap",
    lengthCm: 10,
    widthCm: 10,
    heightCm: 10,
    weightKg: 0.5
  };
  const smallFbs = calculateAllSchemes(
    smallSku,
    {
      ...settings,
      warehouseFulfillmentExtraOperations: {
        [smallBubbleWrapKey]: true,
        [largeBubbleWrapKey]: true,
        [smallShrinkWrapKey]: true,
        [largeShrinkWrapKey]: true
      }
    },
    tariffs
  ).wildberries.fbs;

  assert.equal(largeFbs.breakdown.find((item) => item.key === `pimFulfillmentExtra:${smallBubbleWrapKey}`), undefined);
  assert.equal(largeFbs.breakdown.find((item) => item.key === `pimFulfillmentExtra:${smallShrinkWrapKey}`), undefined);
  assert.equal(largeFbs.breakdown.find((item) => item.key === `pimFulfillmentExtra:${largeBubbleWrapKey}`)?.amountRub, 35.55);
  assert.equal(largeFbs.breakdown.find((item) => item.key === `pimFulfillmentExtra:${largeShrinkWrapKey}`)?.amountRub, 23.37);
  assert.equal(smallFbs.breakdown.find((item) => item.key === `pimFulfillmentExtra:${smallBubbleWrapKey}`)?.amountRub, 29.7);
  assert.equal(smallFbs.breakdown.find((item) => item.key === `pimFulfillmentExtra:${smallShrinkWrapKey}`)?.amountRub, 17.97);
  assert.equal(smallFbs.breakdown.find((item) => item.key === `pimFulfillmentExtra:${largeBubbleWrapKey}`), undefined);
  assert.equal(smallFbs.breakdown.find((item) => item.key === `pimFulfillmentExtra:${largeShrinkWrapKey}`), undefined);
});

test("warehouse receiving markup can be set per visible operation row", () => {
  const boxes = calculateAllSchemes(
    skus[0],
    {
      ...settings,
      warehouseSupplyType: "boxes",
      warehouseOperationMarkupPercents: {
        ...settings.warehouseOperationMarkupPercents,
        receiving: 0
      },
      warehouseOperationRowMarkupPercents: {
        ...settings.warehouseOperationRowMarkupPercents,
        "Ручная выгрузка/отгрузка до 5 кг": 50
      }
    },
    tariffs
  ).wildberries.fbs.breakdown.find((item) => item.key === "pimReceiving");

  assert.equal(boxes?.pimCostWithoutVatRub, 13.14);
  assert.equal(boxes?.amountRub, 19.71);
  assert.equal(boxes?.pimProfitWithoutVatRub, 6.57);
});

test("warehouse shipping uses outbound wording and per-row markup", () => {
  const shipping = calculateAllSchemes(
    skus[0],
    {
      ...settings,
      warehouseOperationMarkupPercents: {
        ...settings.warehouseOperationMarkupPercents,
        shipping: 0
      },
      warehouseOperationRowMarkupPercents: {
        ...settings.warehouseOperationRowMarkupPercents,
        "shipping:Ручная выгрузка/отгрузка до 5 кг": 50
      }
    },
    tariffs
  ).wildberries.fbs.breakdown.find((item) => item.key === "pimShipping");

  assert.equal(shipping?.label, "Отгрузка со склада PIM.Seller");
  assert.equal(shipping?.pimWarehouseGroup, "shipping");
  assert.equal(shipping?.pimWarehouseOperationKey, "shipping:Ручная выгрузка/отгрузка до 5 кг");
  assert.equal(shipping?.pimCostWithoutVatRub, 13.14);
  assert.equal(shipping?.amountRub, 19.71);
  assert.equal(shipping?.pimProfitWithoutVatRub, 6.57);
  assert.match(shipping?.calculationNote ?? "", /Ручная отгрузка до 5 кг/);
  assert.doesNotMatch(shipping?.calculationNote ?? "", /выгрузка\/отгрузка/i);
});

test("middle mile markups split by volume tiers", () => {
  const markedSettings: CalculatorSettings = {
    ...settings,
    middleMileFirstLiterMarkupPercent: 10,
    middleMileAdditionalLiterMarkupPercent: 20,
    middleMileOver190LiterMarkupPercent: 30,
    middleMileFrom351To1000MarkupPercent: 40,
    middleMileFrom1001MarkupPercent: 50
  };
  const skuForLiters = (liters: number): SkuInput => ({
    ...skus[0],
    id: `liters-${liters}`,
    lengthCm: liters,
    widthCm: 10,
    heightCm: 100
  });
  const middleMilePart = (sku: SkuInput) =>
    calculateAllSchemes(sku, markedSettings, tariffs).wildberries.fbs.breakdown.find((item) => item.key === "middleMile");

  const to350 = middleMilePart(skuForLiters(200));
  assert.equal(to350?.pimMiddleMileFirstLiterCostWithoutVatRub, 17.39);
  assert.equal(to350?.pimMiddleMileAdditionalTo190CostWithoutVatRub, 534.87);
  assert.equal(to350?.pimMiddleMileAdditional191To350CostWithoutVatRub, 32.6);
  assert.equal(to350?.amountRub, 703.35);
  assert.equal(to350?.pimProfitWithoutVatRub, 118.49);

  const fixed351 = middleMilePart(skuForLiters(500));
  assert.equal(fixed351?.pimMiddleMileFirstLiterCostWithoutVatRub, 0);
  assert.equal(fixed351?.pimMiddleMileFixed351To1000CostWithoutVatRub, 2826.09);
  assert.equal(fixed351?.amountRub, 3956.53);
  assert.equal(fixed351?.pimProfitWithoutVatRub, 1130.44);
  assert.match(fixed351?.calculationNote ?? "", /фиксированный тариф 351-1000 л = 3\s*956,53 ₽/);
  assert.match(fixed351?.calculationNote ?? "", /Итого: 3\s*956,53 ₽ без НДС/);

  const fixed1001 = middleMilePart(skuForLiters(1200));
  assert.equal(fixed1001?.pimMiddleMileFixedFrom1001CostWithoutVatRub, 5434.78);
  assert.equal(fixed1001?.amountRub, 8152.17);
  assert.equal(fixed1001?.pimProfitWithoutVatRub, 2717.39);
  assert.match(fixed1001?.calculationNote ?? "", /фиксированный тариф 1001\+ л = 8\s*152,17 ₽/);
  assert.match(fixed1001?.calculationNote ?? "", /Итого: 8\s*152,17 ₽ без НДС/);
});

test("fast handover discounts apply only to FBS with marketplace-specific rules", () => {
  const withoutDiscount = calculateAllSchemes(skus[0], settings, tariffs);
  const withDiscount = calculateAllSchemes(skus[0], { ...settings, fastHandover: true }, tariffs);
  const nextIntervals = calculateAllSchemes(
    skus[0],
    {
      ...settings,
      fastHandover: true,
      wbFastHandoverType: "from_13_to_42",
      ozonFastHandoverType: "from_12_to_24"
    },
    tariffs
  );
  const noDiscountIntervals = calculateAllSchemes(
    skus[0],
    {
      ...settings,
      fastHandover: true,
      wbFastHandoverType: "from_42_to_48",
      ozonFastHandoverType: "from_24_to_36"
    },
    tariffs
  );
  const part = (result: typeof withDiscount.wildberries.fbs, key: string) => result.breakdown.find((item) => item.key === key);

  assert.equal(part(withoutDiscount.wildberries.fbo, "commission")?.label, "Комиссия маркетплейса 35.5%");
  assert.equal(part(withDiscount.wildberries.fbo, "commission")?.label, "Комиссия маркетплейса 35.5%");
  assert.equal(part(withDiscount.wildberries.fbs, "commission")?.label, "Комиссия маркетплейса 40%");
  assert.equal(part(withDiscount.wildberries.fbs, "commission")?.amountRub, 1327.87);
  assert.equal(
    part(withDiscount.wildberries.fbs, "commission")?.calculationNote,
    "Цена товара х базовая ставка комиссии 40%."
  );
  assert.equal(part(withDiscount.wildberries.fbs, "commissionDiscount")?.label, "Скидка за быструю сдачу WB 5 п.п.");
  assert.equal(part(withDiscount.wildberries.fbs, "commissionDiscount")?.amountRub, -165.98);
  assert.match(part(withDiscount.wildberries.fbs, "commissionDiscount")?.calculationNote ?? "", /до 13 часов/);
  assert.equal(part(nextIntervals.wildberries.fbs, "commissionDiscount")?.label, "Скидка за быструю сдачу WB 3.5 п.п.");
  assert.equal(part(nextIntervals.wildberries.fbs, "commissionDiscount")?.amountRub, -116.19);
  assert.equal(part(noDiscountIntervals.wildberries.fbs, "commissionDiscount"), undefined);
  assert.equal(part(withDiscount.wildberries.dbs, "commission")?.label, "Комиссия маркетплейса 45%");
  assert.equal(part(withDiscount.wildberries.dbs, "commissionDiscount"), undefined);

  assert.equal(part(withDiscount.ozon.fbo, "commission")?.label, "Комиссия маркетплейса 51%");
  assert.equal(part(withDiscount.ozon.fbs, "commission")?.label, "Комиссия маркетплейса 51%");
  assert.equal(part(withDiscount.ozon.fbs, "commission")?.amountRub, 1693.03);
  assert.equal(part(withDiscount.ozon.fbs, "commission")?.calculationNote, "Цена товара х базовая ставка комиссии 51%.");
  assert.equal(part(withDiscount.ozon.fbs, "commissionDiscount")?.label, "Скидка за быструю сдачу Ozon 3 п.п.");
  assert.equal(part(withDiscount.ozon.fbs, "commissionDiscount")?.amountRub, -99.59);
  assert.match(part(withDiscount.ozon.fbs, "commissionDiscount")?.calculationNote ?? "", /до 12 часов/);
  assert.equal(part(nextIntervals.ozon.fbs, "commissionDiscount")?.label, "Скидка за быструю сдачу Ozon 2 п.п.");
  assert.equal(part(nextIntervals.ozon.fbs, "commissionDiscount")?.amountRub, -66.39);
  assert.equal(part(noDiscountIntervals.ozon.fbs, "commissionDiscount"), undefined);
  assert.equal(part(withDiscount.ozon.dbs, "commission")?.label, "Комиссия маркетплейса 51%");
  assert.equal(part(withDiscount.ozon.dbs, "commissionDiscount"), undefined);
});

test("ozon future commission tariff note disappears after effective date", () => {
  const futureTariffs = cloneTariffs();
  futureTariffs.ozonCommissions = futureTariffs.ozonCommissions.map((entry) => ({ ...entry, effectiveFrom: "9999-12-31" }));
  const futureCommission = calculateAllSchemes(skus[0], settings, futureTariffs).ozon.fbo.breakdown.find((item) => item.key === "commission");
  assert.match(futureCommission?.calculationNote ?? "", /Данные комиссии вступят в силу с 31\.12\.9999/);

  const activeTariffs = cloneTariffs();
  activeTariffs.ozonCommissions = activeTariffs.ozonCommissions.map((entry) => ({ ...entry, effectiveFrom: "2000-01-01" }));
  const activeCommission = calculateAllSchemes(skus[0], settings, activeTariffs).ozon.fbo.breakdown.find((item) => item.key === "commission");
  assert.doesNotMatch(activeCommission?.calculationNote ?? "", /Данные комиссии вступят в силу/);
});

test("dimension warnings are non-blocking and WB SGT does not receive fast handover discount", () => {
  const sgtSku: SkuInput = {
    ...skus[0],
    id: "sgt",
    name: "СГТ товар",
    weightKg: 25,
    lengthCm: 90,
    widthCm: 90,
    heightCm: 20
  };
  const kgtPlusSku: SkuInput = {
    ...skus[0],
    id: "kgt-plus",
    name: "КГТ+ товар",
    weightKg: 2,
    lengthCm: 150,
    widthCm: 5,
    heightCm: 5
  };
  const standardSku: SkuInput = {
    ...skus[0],
    id: "standard",
    name: "МГТ товар",
    weightKg: 12,
    lengthCm: 50,
    widthCm: 40,
    heightCm: 30
  };
  const sgt = calculateAllSchemes(sgtSku, { ...settings, fastHandover: true }, tariffs);
  const kgtPlus = calculateAllSchemes(kgtPlusSku, { ...settings, fastHandover: true }, tariffs);
  const standard = calculateAllSchemes(standardSku, settings, tariffs);
  const commission = sgt.wildberries.fbs.breakdown.find((item) => item.key === "commission");

  assert.equal(sgt.wildberries.fbs.isComplete, true);
  assert.equal(commission?.label, "Комиссия маркетплейса 40%");
  assert.equal(commission?.amountRub, 1327.87);
  assert.ok(sgt.wildberries.fbs.warnings.some((warning) => warning.includes("WB СГТ")));
  assert.ok(sgt.wildberries.fbs.warnings.some((warning) => warning.includes("скидка за быструю сдачу не применяется")));
  assert.deepEqual(sgt.ozon.fbs.warnings.filter((warning) => warning.includes("Ozon КГТ")), []);
  assert.equal(kgtPlus.wildberries.fbs.isComplete, true);
  assert.equal(kgtPlus.wildberries.fbs.breakdown.find((item) => item.key === "commission")?.label, "Комиссия маркетплейса 40%");
  assert.equal(kgtPlus.wildberries.fbs.breakdown.find((item) => item.key === "commissionDiscount")?.label, "Скидка за быструю сдачу WB 5 п.п.");
  assert.ok(kgtPlus.wildberries.fbs.warnings.some((warning) => warning.includes("WB КГТ+")));
  assert.deepEqual(kgtPlus.ozon.fbs.warnings.filter((warning) => warning.includes("Ozon КГТ")), []);
  assert.deepEqual(standard.wildberries.fbs.warnings.filter((warning) => warning.startsWith("Предупреждение:")), []);
  assert.deepEqual(standard.ozon.fbs.warnings.filter((warning) => warning.startsWith("Предупреждение:")), []);
});

test("Ozon KGT FBO/FBS delivery uses the same tariff matrix as standard goods", () => {
  const kgtSku: SkuInput = {
    ...skus[0],
    id: "ozon-kgt",
    name: "Ozon КГТ",
    weightKg: 2,
    lengthCm: 150,
    widthCm: 5,
    heightCm: 5
  };
  const result = calculateAllSchemes(kgtSku, settings, tariffs);

  assert.equal(classifySkuDimensions(kgtSku).ozon, "kgt");
  assert.ok(result.ozon.fbo.isComplete);
  assert.ok(result.ozon.fbs.isComplete);
  assert.ok(result.ozon.dbs.isComplete);
  assert.deepEqual(result.ozon.fbo.warnings.filter((warning) => warning.includes("Ozon КГТ")), []);
  assert.deepEqual(result.ozon.fbs.warnings.filter((warning) => warning.includes("Ozon КГТ")), []);
  assert.equal(result.ozon.fbo.breakdown.find((item) => item.key === "ozonFboLogisticsTariff")?.amountRub, 77.87);
  assert.equal(result.ozon.fbs.breakdown.find((item) => item.key === "ozonFbsLogistics")?.amountRub, 77.87);
  assert.ok(
    result.ozon.dbs.warnings.some(
      (warning) => warning.includes("Ozon КГТ DBS/RFBS") && warning.includes("доставка PIM.Seller считается по расчётному весу")
    )
  );
});

test("Wildberries marketplace logistics use the official WB API tariff model", () => {
  const result = calculateAllSchemes(skus[0], settings, tariffs);
  const fboPart = (key: string) => result.wildberries.fbo.breakdown.find((item) => item.key === key)?.amountRub;
  const fbsPart = (key: string) => result.wildberries.fbs.breakdown.find((item) => item.key === key)?.amountRub;
  const dbsKeys = result.wildberries.dbs.breakdown.map((item) => item.key);
  const wbLogistics = tariffs.logistics.wildberriesLogistics;

  assert.equal(wbLogistics.status, "official WB API import");
  assert.ok(wbLogistics.calculationDate);
  assert.ok(wbLogistics.importedAt);
  assert.match(wbLogistics.calculationDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(wbLogistics.importedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(wbLogistics.firstLiterRub > 0);
  assert.ok(wbLogistics.extraLiterRub > 0);
  assert.ok(wbLogistics.storagePalletDayRub > 0);
  assert.ok(fboPart("wbLastMile")! > 0);
  assert.ok(fboPart("wbAcceptance")! >= 0);
  assert.ok(fboPart("wbStorage")! > 0);
  assert.ok(fbsPart("wbFbsLastMile")! > 0);
  assert.equal(result.wildberries.fbo.isComplete, true);
  assert.ok(result.wildberries.fbo.totalRub > 0);
  assert.equal(dbsKeys.includes("wbLastMile"), false);
  assert.equal(dbsKeys.includes("wbFbsLastMile"), false);
  assert.equal(dbsKeys.includes("wbStorage"), false);
});

test("Wildberries FBS logistics uses marketplace row for selected warehouse federal district", () => {
  const result = calculateAllSchemes(skus[0], settings, tariffs);
  const fbsPart = (key: string) => result.wildberries.fbs.breakdown.find((item) => item.key === key)?.amountRub;
  const warehouse = tariffs.logistics.wildberriesLogistics.warehouses.find((item) => item.name === "Коледино");
  const marketplace = tariffs.logistics.wildberriesLogistics.warehouses.find((item) => item.name === `Маркетплейс: ${warehouse?.geoName}`);

  assert.equal(warehouse?.geoName, "Центральный федеральный округ");
  assert.equal(marketplace?.box?.marketplaceDeliveryCoefPercent, 165);
  assert.equal(marketplace?.box?.marketplaceDeliveryBaseRub, 75.9);
  assert.equal(marketplace?.box?.marketplaceDeliveryAdditionalLiterRub, 23.1);
  assert.equal(fbsPart("wbFbsLastMile"), 837.46);
});

test("Wildberries FBS logistics uses destination federal district when no WB FBO warehouse is selected", () => {
  const result = calculateAllSchemes(skus[0], { ...settings, firstMileCity: "Красноярск", wbWarehouse: "" }, tariffs);
  const logisticsPart = result.wildberries.fbs.breakdown.find((item) => item.key === "wbFbsLastMile");
  const marketplace = tariffs.logistics.wildberriesLogistics.warehouses.find((item) => item.name === "Маркетплейс: Сибирский федеральный округ");
  const liters = calculateSkuMetrics(skus[0]).volumeLiters;
  const expectedWithVat = money(
    (marketplace?.box?.marketplaceDeliveryBaseRub ?? 0) +
      Math.max(0, liters - 1) * (marketplace?.box?.marketplaceDeliveryAdditionalLiterRub ?? 0)
  );

  assert.equal(marketplace?.box?.marketplaceDeliveryCoefPercent, 200);
  assert.equal(logisticsPart?.amountRub, money(expectedWithVat / 1.22));
  assert.match(logisticsPart?.calculationNote ?? "", /Маркетплейс: Сибирский федеральный округ/);
  assert.ok(logisticsPart);
  assert.ok(!result.wildberries.fbs.warnings.some((warning) => warning.includes("Не найден тариф логистики WB FBS")));
});

test("Wildberries FBS SGT logistics uses marketplace SGT row for selected warehouse federal district", () => {
  const sgtSku: SkuInput = {
    ...skus[0],
    id: "sgt-fbs",
    name: "СГТ FBS",
    weightKg: 25,
    lengthCm: 90,
    widthCm: 90,
    heightCm: 20
  };
  const result = calculateAllSchemes(sgtSku, settings, tariffs);
  const logisticsPart = result.wildberries.fbs.breakdown.find((item) => item.key === "wbFbsLastMile");
  const warehouse = tariffs.logistics.wildberriesLogistics.warehouses.find((item) => item.name === "Коледино");
  const marketplace = tariffs.logistics.wildberriesLogistics.warehouses.find((item) => item.name === `Маркетплейс: ${warehouse?.geoName} СГТ`);

  assert.equal(classifySkuDimensions(sgtSku).wildberries, "sgt");
  assert.equal(warehouse?.geoName, "Центральный федеральный округ");
  assert.equal(marketplace?.box?.marketplaceDeliveryCoefPercent, 75);
  assert.equal(marketplace?.box?.marketplaceDeliveryBaseRub, 34.5);
  assert.equal(marketplace?.box?.marketplaceDeliveryAdditionalLiterRub, 10.5);
  assert.equal(logisticsPart?.label, "Логистика WB FBS СГТ");
  assert.equal(logisticsPart?.amountRub, 1413.93);
  assert.ok(!result.wildberries.fbs.warnings.some((warning) => warning.includes("не найдена СГТ-строка тарифа")));
});

test("Wildberries FBO monopallet storage uses acceptance storage tariff", () => {
  const result = calculateAllSchemes(skus[0], { ...settings, wbSupplyType: "pallet" }, tariffs);
  const fboPart = (key: string) => result.wildberries.fbo.breakdown.find((item) => item.key === key)?.amountRub;
  const warehouse = tariffs.logistics.wildberriesLogistics.warehouses.find((item) => item.name === "Коледино");

  assert.equal(warehouse?.acceptance?.pallet?.deliveryCoefPercent, 200);
  assert.equal(warehouse?.acceptance?.pallet?.storageBaseLiterRub, 53.75);
  assert.equal(fboPart("wbLastMile"), 1015.11);
  assert.equal(fboPart("wbStorage"), 44.06);
});

test("Wildberries FBO box uses official non-SGT warehouse tariff row", () => {
  const result = calculateAllSchemes(skus[0], { ...settings, wbWarehouse: "Коледино", wbSupplyType: "box" }, tariffs);
  const fboPart = (key: string) => result.wildberries.fbo.breakdown.find((item) => item.key === key);
  const warehouse = tariffs.logistics.wildberriesLogistics.warehouses.find((item) => item.name === "Коледино");
  const sgtWarehouse = tariffs.logistics.wildberriesLogistics.warehouses.find((item) => item.name === "Коледино СГТ");
  const liters = calculateSkuMetrics(skus[0]).volumeLiters;
  const expectedDeliveryWithVat = money(
    (warehouse?.acceptance?.box?.deliveryBaseLiterRub ?? 0) +
      Math.max(0, liters - 1) * (warehouse?.acceptance?.box?.deliveryAdditionalLiterRub ?? 0)
  );
  const expectedDelivery = money(
    ((warehouse?.acceptance?.box?.deliveryBaseLiterRub ?? 0) +
      Math.max(0, liters - 1) * (warehouse?.acceptance?.box?.deliveryAdditionalLiterRub ?? 0)) /
      1.22
  );
  const expectedStorageWithVat = money(
    ((warehouse?.acceptance?.box?.storageBaseLiterRub ?? 0) +
      Math.max(0, liters - 1) * (warehouse?.acceptance?.box?.storageAdditionalLiterRub ?? 0)) *
      settings.storageDays
  );
  const expectedStorage = money(
    (((warehouse?.acceptance?.box?.storageBaseLiterRub ?? 0) +
      Math.max(0, liters - 1) * (warehouse?.acceptance?.box?.storageAdditionalLiterRub ?? 0)) *
      settings.storageDays) /
      1.22
  );

  assert.equal(warehouse?.acceptance?.box?.allowUnload, true);
  assert.ok((warehouse?.acceptance?.box?.coefficient ?? 1) <= 0);
  assert.equal(warehouse?.acceptance?.box?.deliveryCoefPercent, 205);
  assert.equal(warehouse?.acceptance?.box?.storageCoefPercent, 200);
  assert.equal(sgtWarehouse, undefined);
  assert.equal(fboPart("wbAcceptance")?.amountRub, 0);
  assert.equal(fboPart("wbLastMile")?.amountWithVatRub, expectedDeliveryWithVat);
  assert.equal(fboPart("wbLastMile")?.amountRub, expectedDelivery);
  assert.equal(fboPart("wbStorage")?.amountWithVatRub, expectedStorageWithVat);
  assert.equal(fboPart("wbStorage")?.amountRub, expectedStorage);
  assert.match(fboPart("wbStorage")?.calculationNote ?? "", /базовая ставка 0,08 ₽\/л\/дн/);
  assert.match(fboPart("wbStorage")?.calculationNote ?? "", /коэффициент склада 200%/);
  assert.match(fboPart("wbStorage")?.calculationNote ?? "", /Объём 41,944 л/);
  assert.match(fboPart("wbStorage")?.calculationNote ?? "", /\(0,16 ₽ \+ 40,944 доп\. л × 0,16 ₽\) × 30 дн\. = 201,33 ₽ с НДС/);
  assert.match(fboPart("wbLastMile")?.calculationNote ?? "", /46 ₽ за 1-й л \+ 40,944 доп\. л × 14 ₽\/л/);
  assert.match(fboPart("wbLastMile")?.calculationNote ?? "", /Ставки после коэффициента: 94,3 ₽ за 1-й л и 28,7 ₽\/доп\. л/);
  assert.match(fboPart("wbLastMile")?.calculationNote ?? "", /коэффициент склада 205%/);
  assert.match(fboPart("wbAcceptance")?.calculationNote ?? "", /Приёмка WB бесплатна/);
  assert.match(fboPart("wbAcceptance")?.calculationNote ?? "", /Итого: 0 ₽/);
  assert.doesNotMatch(fboPart("wbAcceptance")?.calculationNote ?? "", /allowUnload|коэффициент приёмки -1/);
  assert.ok(!result.wildberries.fbo.warnings.some((warning) => warning.includes("Не найден тариф приёмки")));
  assert.ok(!result.wildberries.fbo.warnings.some((warning) => warning.includes("недоступна")));
});

test("Wildberries FBO keeps totals when box acceptance is temporarily unavailable", () => {
  const result = calculateAllSchemes(skus[0], { ...settings, firstMileCity: "Новосибирск", wbWarehouse: "Новосибирск", wbSupplyType: "box" }, tariffs);
  const acceptance = result.wildberries.fbo.breakdown.find((item) => item.key === "wbAcceptance");

  assert.equal(result.wildberries.fbo.isComplete, true);
  assert.ok(result.wildberries.fbo.totalRub > 0);
  assert.equal(acceptance?.amountRub, 0);
  assert.equal(acceptance?.isWarning, true);
  assert.match(acceptance?.calculationNote ?? "", /Тип поставки "Короб" в настоящее время на склад "Новосибирск" недоступен/);
  assert.match(acceptance?.calculationNote ?? "", /используется тариф приёмки 0 ₽/);
  assert.ok(!result.wildberries.fbo.warnings.some((warning) => warning.includes("Не найден тариф приёмки")));
});

test("legacy saved calculations ignore the removed WB sales distribution index", () => {
  const legacySettings = hydrateCalculatorSettings(settings, { ...settings, salesDistributionIndex: 0.5 });
  const baseline = calculateAllSchemes(skus[0], settings, tariffs).wildberries.fbo.breakdown.find((item) => item.key === "wbLastMile");
  const legacy = calculateAllSchemes(skus[0], legacySettings, tariffs).wildberries.fbo.breakdown.find((item) => item.key === "wbLastMile");

  assert.equal(legacy?.amountRub, baseline?.amountRub);
  assert.equal(legacy?.amountWithVatRub, baseline?.amountWithVatRub);
  assert.doesNotMatch(legacy?.calculationNote ?? "", /Индекс распределения продаж/);
});

test("Ozon marketplace logistics use the current FBO/FBS tariff matrix", () => {
  const result = calculateAllSchemes(skus[0], settings, tariffs);
  const fboPart = (key: string) => result.ozon.fbo.breakdown.find((item) => item.key === key)?.amountRub;
  const fbsPart = (key: string) => result.ozon.fbs.breakdown.find((item) => item.key === key)?.amountRub;
  const dbsKeys = result.ozon.dbs.breakdown.map((item) => item.key);
  const nonlocal = calculateAllSchemes(
    skus[0],
    { ...settings, ozonDeliveryCluster: "Казань" },
    tariffs
  );
  const nonlocalFbo = nonlocal.ozon.fbo;
  const nonlocalFbs = nonlocal.ozon.fbs;
  const nonlocalFboPart = (key: string) => nonlocalFbo.breakdown.find((item) => item.key === key)?.amountRub;
  const nonlocalFbsPart = (key: string) => nonlocalFbs.breakdown.find((item) => item.key === key)?.amountRub;
  const localKazan = calculateAllSchemes(
    skus[0],
    { ...settings, ozonOriginCluster: "Казань", ozonDeliveryCluster: "Казань" },
    tariffs
  ).ozon.fbo;
  const localUnlisted = calculateAllSchemes(
    skus[0],
    { ...settings, ozonOriginCluster: "Красноярск", ozonDeliveryCluster: "Красноярск" },
    tariffs
  ).ozon.fbo;

  assert.equal(tariffs.logistics.ozonLogistics.status, "business confirmed Ozon FBO/FBS logistics source");
  assert.equal(tariffs.logistics.ozonLogistics.cityToCluster["Москва"], "Москва, МО и Дальние регионы");
  assert.ok(tariffs.logistics.ozonLogistics.originClusters.includes(settings.ozonOriginCluster));
  assert.ok(tariffs.logistics.ozonLogistics.deliveryClusters.includes("Казань"));
  assert.equal(tariffs.logistics.ozonLogistics.pickupPointRub, 25);
  assert.equal(tariffs.logistics.ozonLogistics.fbsAcceptanceRub, 20);
  assert.equal(tariffs.logistics.ozonLogistics.tariffSource, "logistika-fbo-fbs-28082026_1784031962.xlsx");
  assert.equal(tariffs.logistics.ozonLogistics.tariffEffectiveFrom, "2026-08-28");
  assert.equal(tariffs.logistics.ozonLogistics.localSaleDiscountSource, "Ozon_FBO Скидки за локальную продажу.xlsx");
  assert.equal(tariffs.logistics.ozonLogistics.localSaleDiscountEffectiveFrom, "2026-08-30");
  assert.equal(
    tariffs.logistics.ozonLogistics.localSaleDiscounts.find((item) => item.deliveryCluster === "Казань")?.percent,
    0.03
  );
  assert.equal(
    tariffs.logistics.ozonLogistics.localSaleDiscounts.find((item) => item.deliveryCluster === "Красноярск"),
    undefined
  );
  assert.equal(tariffs.logistics.ozonLogistics.storageFreeDaysSource, "Озон_Сроки_бесплатного_размещения_010626_1778767885.xlsx");
  assert.equal(tariffs.logistics.ozonLogistics.storageRates?.standardRubPerLiterDay, 2.5);
  assert.equal(tariffs.logistics.ozonLogistics.storageRates?.kgtRubPerLiterDay, 0.1);
  assert.equal(fboPart("ozonFboLogisticsTariff"), 202.46);
  assert.equal(fboPart("ozonFboNonlocalMarkup"), undefined);
  assert.equal(fboPart("ozonFboStorage"), 0);
  assert.equal(fboPart("ozonPickupPoint"), 20.49);
  assert.equal(fbsPart("ozonFbsAcceptance"), 16.39);
  assert.equal(fbsPart("ozonFbsLogistics"), 202.46);
  assert.equal(fbsPart("ozonFbsNonlocalMarkup"), undefined);
  assert.equal(fbsPart("ozonFboStorage"), undefined);
  assert.equal(fbsPart("ozonPickupPoint"), 20.49);
  assert.equal(nonlocalFboPart("ozonFboLogisticsTariff"), 313.11);
  assert.equal(nonlocalFboPart("ozonFboNonlocalMarkup"), undefined);
  assert.equal(nonlocalFbsPart("ozonFbsLogistics"), 313.11);
  assert.equal(nonlocalFbsPart("ozonFbsNonlocalMarkup"), undefined);
  assert.deepEqual(nonlocalFbo.warnings, []);
  assert.deepEqual(nonlocalFbs.warnings, []);
  assert.equal(localKazan.breakdown.find((item) => item.key === "commission")?.label, "Комиссия маркетплейса 51%");
  assert.equal(localKazan.breakdown.find((item) => item.key === "commission")?.amountWithVatRub, 2065.5);
  assert.equal(localKazan.breakdown.find((item) => item.key === "commissionDiscount")?.amountWithVatRub, -121.5);
  assert.match(localKazan.breakdown.find((item) => item.key === "commissionDiscount")?.calculationNote ?? "", /локальная продажа/);
  assert.equal(localUnlisted.breakdown.find((item) => item.key === "commission")?.label, "Комиссия маркетплейса 51%");
  assert.equal(dbsKeys.includes("ozonFboLogisticsTariff"), false);
  assert.equal(dbsKeys.includes("ozonFbsLogistics"), false);
  assert.equal(dbsKeys.includes("ozonFboStorage"), false);
  assert.equal(dbsKeys.includes("ozonPickupPoint"), false);
});

test("ozon future logistics tariff note disappears after effective date", () => {
  const futureTariffs = cloneTariffs();
  futureTariffs.logistics.ozonLogistics.tariffEffectiveFrom = "9999-12-31";
  const futureLogistics = calculateAllSchemes(skus[0], settings, futureTariffs).ozon.fbo.breakdown.find(
    (item) => item.key === "ozonFboLogisticsTariff"
  );
  assert.match(futureLogistics?.calculationNote ?? "", /Данные логистики вступят в силу с 31\.12\.9999/);

  const activeTariffs = cloneTariffs();
  activeTariffs.logistics.ozonLogistics.tariffEffectiveFrom = "2000-01-01";
  const activeLogistics = calculateAllSchemes(skus[0], settings, activeTariffs).ozon.fbo.breakdown.find(
    (item) => item.key === "ozonFboLogisticsTariff"
  );
  assert.doesNotMatch(activeLogistics?.calculationNote ?? "", /Данные логистики вступят в силу/);
});

test("Ozon FBO storage uses free placement days by product type and Ozon dimension class", () => {
  const result = calculateAllSchemes(skus[2], { ...settings, storageDays: 60 }, tariffs);
  const storage = result.ozon.fbo.breakdown.find((item) => item.key === "ozonFboStorage");
  const fbsStorage = result.ozon.fbs.breakdown.find((item) => item.key === "ozonFboStorage");
  const dbsStorage = result.ozon.dbs.breakdown.find((item) => item.key === "ozonFboStorage");
  const tableFreeDays = tariffs.logistics.ozonLogistics.storageFreeDays?.find(
    (item) => item.category === "Столы" && item.productType === "Стол обеденный"
  );

  assert.equal(classifySkuDimensions(skus[2]).ozon, "kgt");
  assert.equal(tableFreeDays?.standardDays, 120);
  assert.equal(tableFreeDays?.kgtDays, 30);
  assert.equal(storage?.label, "Хранение Ozon FBO (30 дн. бесплатно)");
  assert.equal(storage?.amountWithVatRub, 363.83);
  assert.equal(storage?.amountWithoutVatRub, 298.22);
  assert.equal(storage?.amountRub, 298.22);
  assert.equal(fbsStorage, undefined);
  assert.equal(dbsStorage, undefined);
});

test("Ozon marketplace tariffs are treated as VAT-inclusive source amounts", () => {
  const result = calculateAllSchemes(
    skus[2],
    { ...settings, ozonDeliveryCluster: "Казань", storageDays: 60 },
    tariffs
  ).ozon;
  const fboPart = (key: string) => result.fbo.breakdown.find((item) => item.key === key);
  const fbsPart = (key: string) => result.fbs.breakdown.find((item) => item.key === key);
  const dbsPart = (key: string) => result.dbs.breakdown.find((item) => item.key === key);
  const ozonMarketplaceItems = [result.fbo, result.fbs, result.dbs].flatMap((scheme) =>
    scheme.breakdown.filter((item) => item.source === "marketplace")
  );

  assert.ok(ozonMarketplaceItems.every((item) => item.vatMode === "with_vat"));
  assert.ok(ozonMarketplaceItems.every((item) => item.vatNote === "без НДС"));
  assert.equal(fboPart("commission")?.amountWithVatRub, 7395);
  assert.equal(fboPart("commission")?.amountRub, 6061.48);
  assert.equal(fboPart("ozonFboLogisticsTariff")?.amountWithVatRub, 857);
  assert.equal(fboPart("ozonFboLogisticsTariff")?.amountRub, 702.46);
  assert.equal(fboPart("ozonFboNonlocalMarkup"), undefined);
  assert.equal(fboPart("ozonFboStorage")?.amountWithVatRub, 363.83);
  assert.equal(fboPart("ozonFboStorage")?.amountRub, 298.22);
  assert.equal(fboPart("ozonPickupPoint")?.amountWithVatRub, 25);
  assert.equal(fboPart("ozonPickupPoint")?.amountRub, 20.49);
  assert.equal(fbsPart("ozonFbsAcceptance")?.amountWithVatRub, 20);
  assert.equal(fbsPart("ozonFbsAcceptance")?.amountRub, 16.39);
  assert.equal(fbsPart("ozonFbsLogistics")?.amountWithVatRub, 857);
  assert.equal(fbsPart("ozonFbsLogistics")?.amountRub, 702.46);
  assert.equal(dbsPart("commission")?.amountWithVatRub, 7395);
  assert.equal(dbsPart("commission")?.amountRub, 6061.48);
});

test("every SKU returns all six marketplace and scheme combinations", () => {
  for (const sku of skus) {
    const result = calculateAllSchemes(sku, settings, tariffs);
    const flat = flattenResults(result);
    assert.equal(flat.length, 6);
    assert.deepEqual(
      flat.map((item) => `${item.marketplace}:${item.scheme}`),
      ["wildberries:fbo", "wildberries:fbs", "wildberries:dbs", "ozon:fbo", "ozon:fbs", "ozon:dbs"]
    );
    assert.ok(flat.every((item) => item.totalRub > 0));
    assert.ok(flat.every((item) => item.breakdown.some((part) => part.key === "firstMile")));
  }
});

test("scheme totals equal the rounded sum of their breakdown items", () => {
  const result = calculateAllSchemes(skus[1], settings, tariffs);
  for (const scheme of flattenResults(result)) {
    const sum = Math.round(scheme.breakdown.reduce((total, item) => total + (item.isReferenceOnly ? 0 : item.amountRub), 0) * 100) / 100;
    assert.equal(scheme.totalRub, sum);
  }
});

test("display breakdown follows client article order without changing totals", () => {
  const result = calculateAllSchemes(skus[0], settings, tariffs);
  const expectedOrders = new Map([
    [result.wildberries.fbo, ["Первая миля", "Комиссия маркетплейса 35.5%", "Приёмка WB", "Хранение WB", "Логистика WB до покупателя"]],
    [result.wildberries.fbs, ["Первая миля", "Комиссия маркетплейса 40%", "Операции PIM.Seller", "Средняя миля", "Логистика WB FBS"]],
    [result.wildberries.dbs, ["Первая миля", "Комиссия маркетплейса 45%", "Операции PIM.Seller", "Последняя миля"]],
    [result.ozon.fbo, ["Первая миля", "Комиссия маркетплейса 51%", "Хранение Ozon", "Логистика Ozon", "Доставка до ПВЗ"]],
    [result.ozon.fbs, ["Первая миля", "Комиссия маркетплейса 51%", "Операции PIM.Seller", "Средняя миля", "Приёмка отправления", "Логистика Ozon", "Доставка до ПВЗ"]],
    [result.ozon.dbs, ["Первая миля", "Комиссия маркетплейса 51%", "Операции PIM.Seller", "Последняя миля"]]
  ]);

  for (const schemeResult of flattenResults(result)) {
    const displayItems = breakdownItemsForDisplay(schemeResult);
    const displaySum = Math.round(displayItems.reduce((total, item) => total + (item.isReferenceOnly ? 0 : item.amountRub), 0) * 100) / 100;

    assert.equal(displaySum, schemeResult.totalRub);
    assert.deepEqual(displayItems.map((item) => item.label), expectedOrders.get(schemeResult));
  }

  for (const schemeResult of [result.wildberries.fbs, result.wildberries.dbs, result.ozon.fbs, result.ozon.dbs]) {
    const displayItems = breakdownItemsForDisplay(schemeResult);
    assert.equal(displayItems.some((item) => item.key === "pimReceiving"), false);
    assert.equal(displayItems.some((item) => item.key === "pimFulfillment"), false);
    assert.equal(displayItems.filter((item) => item.key === "warehouseOperations").length, 1);
    assert.match(displayItems.find((item) => item.key === "warehouseOperations")?.calculationNote ?? "", /Итого:/);
    assert.doesNotMatch(displayItems.find((item) => item.key === "warehouseOperations")?.calculationNote ?? "", /маржа|Себестоимость/i);
  }
});

test("FBS is a commercial PIM scheme with first mile, warehouse operations and middle mile", () => {
  const commercialSettings: CalculatorSettings = {
    ...settings,
    firstMileMarkupPercent: 10,
    warehouseOperationMarkupPercents: {
      receiving: 20,
      storage: 20,
      fulfillment: 20,
      shipping: 20
    },
    middleMileFirstLiterMarkupPercent: 20,
    middleMileAdditionalLiterMarkupPercent: 20,
    middleMileOver190LiterMarkupPercent: 20,
    middleMileFrom351To1000MarkupPercent: 20,
    middleMileFrom1001MarkupPercent: 20
  };
  const result = calculateAllSchemes(skus[0], commercialSettings, tariffs);
  const fbsResults = [result.wildberries.fbs, result.ozon.fbs];

  for (const fbs of fbsResults) {
    const byKey = new Map(fbs.breakdown.map((item) => [item.key, item]));
    const warehouseItems = fbs.breakdown.filter((item) => item.pimProfitCenter === "warehouse");
    const totalFromItems = money(fbs.breakdown.reduce((total, item) => total + item.amountRub, 0));

    assert.equal(fbs.scheme, "fbs");
    assert.equal(fbs.breakdown.some((item) => item.isReferenceOnly), false);
    assert.equal(byKey.get("firstMile")?.pimProfitCenter, "firstMile");
    assert.equal(byKey.get("middleMile")?.pimProfitCenter, "middleMile");
    assert.ok(warehouseItems.length > 0);
    assert.equal(byKey.has("lastMile"), false);
    assert.ok((byKey.get("firstMile")?.pimProfitWithoutVatRub ?? 0) > 0);
    assert.ok((byKey.get("middleMile")?.pimProfitWithoutVatRub ?? 0) > 0);
    assert.ok(warehouseItems.some((item) => (item.pimProfitWithoutVatRub ?? 0) > 0));
    assert.equal(fbs.totalRub, totalFromItems);
  }

  assert.equal(result.wildberries.fbs.breakdown.some((item) => item.key === "wbFbsLastMile"), true);
  assert.equal(result.ozon.fbs.breakdown.some((item) => item.key === "ozonFbsLogistics"), true);
  assert.equal(result.ozon.fbs.breakdown.some((item) => item.key === "ozonPickupPoint"), true);
});

test("DBS is a commercial PIM scheme with first mile, warehouse operations and last mile", () => {
  const commercialSettings: CalculatorSettings = {
    ...settings,
    firstMileMarkupPercent: 10,
    warehouseOperationMarkupPercents: {
      receiving: 20,
      storage: 20,
      fulfillment: 20,
      shipping: 20
    },
    lastMileBaseMarkupPercent: 30,
    lastMileAdditionalKgMarkupPercent: 30
  };
  const result = calculateAllSchemes(skus[0], commercialSettings, tariffs);
  const dbsResults = [result.wildberries.dbs, result.ozon.dbs];

  for (const dbs of dbsResults) {
    const byKey = new Map(dbs.breakdown.map((item) => [item.key, item]));
    const warehouseItems = dbs.breakdown.filter((item) => item.pimProfitCenter === "warehouse");
    const totalFromItems = money(dbs.breakdown.reduce((total, item) => total + item.amountRub, 0));

    assert.equal(dbs.scheme, "dbs");
    assert.equal(dbs.breakdown.some((item) => item.isReferenceOnly), false);
    assert.equal(byKey.get("firstMile")?.pimProfitCenter, "firstMile");
    assert.equal(byKey.get("lastMile")?.pimProfitCenter, "lastMile");
    assert.ok(warehouseItems.length > 0);
    assert.equal(byKey.has("middleMile"), false);
    assert.equal(byKey.has("wbFbsLastMile"), false);
    assert.equal(byKey.has("ozonFbsLogistics"), false);
    assert.equal(byKey.has("ozonPickupPoint"), false);
    assert.equal(byKey.has("ozonFbsAcceptance"), false);
    assert.ok((byKey.get("firstMile")?.pimProfitWithoutVatRub ?? 0) > 0);
    assert.ok((byKey.get("lastMile")?.pimProfitWithoutVatRub ?? 0) > 0);
    assert.ok(warehouseItems.some((item) => (item.pimProfitWithoutVatRub ?? 0) > 0));
    assert.equal(dbs.totalRub, totalFromItems);
  }
});

test("golden furniture examples have stable best options", () => {
  const bestBySku = skus.map((sku) => {
    const best = findBestResult(calculateAllSchemes(sku, settings, tariffs));
    return `${sku.id}:${best.marketplace}:${best.scheme}`;
  });
  assert.deepEqual(bestBySku, ["hanger:ozon:fbo", "cabinet:ozon:fbo", "table:wildberries:dbs"]);
});
