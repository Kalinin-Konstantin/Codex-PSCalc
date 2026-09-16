import assert from "node:assert/strict";
import { test } from "node:test";
import { buildWildberriesLogisticsSnapshot } from "../src/lib/wb-tariffs-refresh.ts";
import type { LogisticsAssumptions } from "../src/lib/types";

test("WB refresh preserves the last acceptance tariffs while the acceptance endpoint is unavailable", () => {
  const fallbackAcceptance = {
    box: {
      date: "2026-07-29T00:00:00Z",
      warehouseID: 206236,
      allowUnload: true,
      coefficient: -1,
      boxTypeID: 2,
      storageCoefPercent: 280,
      deliveryCoefPercent: 280,
      deliveryBaseLiterRub: 128.8,
      deliveryAdditionalLiterRub: 39.2,
      storageBaseLiterRub: 0.22,
      storageAdditionalLiterRub: 0.22,
      isSortingCenter: false
    }
  };
  const fallbackSnapshot = {
    firstLiterRub: 46,
    extraLiterRub: 14,
    storagePalletDayRub: 23,
    defaultKtr: 1,
    warehouses: [
      {
        name: "Белые Столбы",
        warehouseCoeff: 2.8,
        fbsCoeff: 2.8,
        acceptance: fallbackAcceptance
      }
    ]
  } as LogisticsAssumptions["wildberriesLogistics"];

  const snapshot = buildWildberriesLogisticsSnapshot({
    date: "2026-09-16",
    boxResponse: {
      response: {
        data: {
          warehouseList: [
            {
              warehouseName: "Белые Столбы",
              boxDeliveryBase: "46",
              boxDeliveryLiter: "14",
              boxDeliveryCoefExpr: "300",
              boxDeliveryMarketplaceBase: "50",
              boxDeliveryMarketplaceLiter: "15",
              boxDeliveryMarketplaceCoefExpr: "310",
              boxStorageBase: "0.1",
              boxStorageLiter: "0.1",
              boxStorageCoefExpr: "300",
              geoName: "Центральный ФО"
            }
          ]
        }
      }
    },
    palletResponse: { response: { data: { warehouseList: [] } } },
    acceptanceRows: [],
    acceptanceUnavailable: true,
    fallbackSnapshot
  });

  assert.equal(snapshot.calculationDate, "2026-09-16");
  assert.equal(snapshot.warehouses[0]?.box?.deliveryCoefPercent, 300);
  assert.deepEqual(snapshot.warehouses[0]?.acceptance?.box, fallbackAcceptance.box);
  assert.equal(snapshot.warehouses[0]?.acceptance?.pallet, null);
  assert.match(snapshot.status ?? "", /acceptance tariffs preserved/);
});

test("WB refresh rejects an empty tariff response", () => {
  assert.throws(
    () => buildWildberriesLogisticsSnapshot({
      date: "2026-09-16",
      boxResponse: { response: { data: { warehouseList: [] } } },
      palletResponse: { response: { data: { warehouseList: [] } } },
      acceptanceRows: []
    }),
    /no supported warehouses/
  );
});

test("WB refresh rejects a partial warehouse list before replacing the last snapshot", () => {
  const fallbackSnapshot = {
    warehouses: Array.from({ length: 25 }, (_, index) => ({ name: `Склад ${index}` }))
  } as LogisticsAssumptions["wildberriesLogistics"];
  assert.throws(
    () => buildWildberriesLogisticsSnapshot({
      date: "2026-09-16",
      boxResponse: { response: { data: { warehouseList: [{ warehouseName: "Склад 0" }] } } },
      palletResponse: { response: { data: { warehouseList: [] } } },
      acceptanceRows: [],
      fallbackSnapshot
    }),
    /incomplete warehouse list \(1\/25 known warehouses\)/
  );
});
