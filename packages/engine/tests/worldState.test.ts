import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import BRA from "../../data/countries/BRA.json";
import CHN from "../../data/countries/CHN.json";
import COL from "../../data/countries/COL.json";
import DEU from "../../data/countries/DEU.json";
import ESP from "../../data/countries/ESP.json";
import GBR from "../../data/countries/GBR.json";
import JPN from "../../data/countries/JPN.json";
import MEX from "../../data/countries/MEX.json";
import RDM from "../../data/countries/RDM.json";
import RUS from "../../data/countries/RUS.json";
import SAU from "../../data/countries/SAU.json";
import USA from "../../data/countries/USA.json";
import { createInitialState, INITIAL_GLOBAL_ENVIRONMENT } from "../src/core/initState";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import {
  assertCountryId,
  createZeroBilateralMatrix,
  GameOverStateSchema,
  GameStatusSchema,
  getBilateralValue,
  isCountryId,
  MAX_TRADE_FRICTION,
  validateBilateralMatrixKeys,
  validateBilateralTradeMatrix,
  validateTradeFrictionMatrix,
  type BilateralTradeMatrix,
  type WorldState,
} from "../src/schema/worldState";

const REAL_PROFILES = { ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA };

const profiles: Array<[string, CountryProfile]> = Object.entries(REAL_PROFILES).map(
  ([id, raw]) => [id, CountryProfileSchema.parse(raw)],
);
const countryIds = profiles.map(([id]) => id);

const colProfile = CountryProfileSchema.parse(COL);
const rdmProfile = CountryProfileSchema.parse(RDM);

/** Mutación de prueba sin `!`: falla si la fila no existe. */
function setBilateral(
  matrix: BilateralTradeMatrix,
  from: string,
  to: string,
  value: number,
): void {
  const row = matrix[from];
  if (row === undefined) throw new Error(`fila ausente: ${from}`);
  row[to] = value;
}

describe("createZeroBilateralMatrix", () => {
  it("crea todas las filas y celdas en 0 con filas independientes", () => {
    const ids = ["COL", "RDM", "USA"];
    const matrix = createZeroBilateralMatrix(ids);

    expect(Object.keys(matrix).sort()).toEqual([...ids].sort());
    for (const from of ids) {
      for (const to of ids) {
        expect(getBilateralValue(matrix, from, to)).toBe(0);
      }
    }
    expect(matrix.COL).not.toBe(matrix.RDM);
  });

  it("rechaza IDs duplicados e IDs que no son ISO3", () => {
    expect(() => createZeroBilateralMatrix(["COL", "COL"])).toThrow(/duplicado/);
    expect(() => createZeroBilateralMatrix(["COL", "col"])).toThrow(/ISO3/);
  });
});

describe("getBilateralValue", () => {
  it("lee valores existentes y la diagonal", () => {
    const matrix = createZeroBilateralMatrix(["COL", "USA"]);
    setBilateral(matrix, "COL", "USA", 12.5);

    expect(getBilateralValue(matrix, "COL", "USA")).toBe(12.5);
    expect(getBilateralValue(matrix, "COL", "COL")).toBe(0);
  });

  it("devuelve el fallback cuando faltan fila o celda", () => {
    const partial: BilateralTradeMatrix = { COL: { USA: 4 } };

    expect(getBilateralValue(partial, "COL", "USA")).toBe(4);
    expect(getBilateralValue(partial, "USA", "COL")).toBe(0);
    expect(getBilateralValue(partial, "USA", "COL", 7)).toBe(7);
    expect(getBilateralValue(partial, "COL", "RDM", 2)).toBe(2);
  });

  it("lanza en lugar de devolver NaN o Infinity", () => {
    const broken: BilateralTradeMatrix = { COL: { USA: Number.NaN } };
    const infinite: BilateralTradeMatrix = { COL: { USA: Number.POSITIVE_INFINITY } };

    expect(() => getBilateralValue(broken, "COL", "USA")).toThrow(/COL -> USA/);
    expect(() => getBilateralValue(infinite, "COL", "USA")).toThrow(RangeError);
  });

  it("no confunde propiedades heredadas con claves propias", () => {
    const matrix = createZeroBilateralMatrix(["COL"]);
    expect(getBilateralValue(matrix, "COL", "toString")).toBe(0);
    expect(getBilateralValue(matrix, "COL", "toString", 3)).toBe(3);
    expect(getBilateralValue(matrix, "toString", "COL")).toBe(0);
  });

  it("rechaza un fallback no finito", () => {
    const partial: BilateralTradeMatrix = { COL: { USA: 4 } };
    expect(() => getBilateralValue(partial, "USA", "COL", Number.NaN)).toThrow(RangeError);
  });
});

describe("validateBilateralMatrixKeys", () => {
  it("acepta una matriz completa", () => {
    const matrix = createZeroBilateralMatrix(countryIds);
    expect(validateBilateralMatrixKeys(matrix, countryIds)).toEqual([]);
  });

  it("detecta fila y celda faltantes", () => {
    const missingRow = createZeroBilateralMatrix(["COL", "USA"]);
    delete missingRow.USA;
    expect(validateBilateralMatrixKeys(missingRow, ["COL", "USA"])).toContainEqual(
      expect.stringMatching(/falta la fila "USA"/),
    );

    const missingCell = createZeroBilateralMatrix(["COL", "USA"]);
    delete missingCell["COL"]?.["USA"];
    expect(validateBilateralMatrixKeys(missingCell, ["COL", "USA"])).toContainEqual(
      expect.stringMatching(/falta la celda "COL" -> "USA"/),
    );
  });

  it("detecta filas y celdas inesperadas", () => {
    const extraRow = createZeroBilateralMatrix(["COL", "USA"]);
    extraRow.XXX = { COL: 0, USA: 0 };
    expect(validateBilateralMatrixKeys(extraRow, ["COL", "USA"])).toContainEqual(
      expect.stringMatching(/fila inesperada "XXX"/),
    );

    const extraCell = createZeroBilateralMatrix(["COL", "USA"]);
    setBilateral(extraCell, "COL", "XXX", 0);
    expect(validateBilateralMatrixKeys(extraCell, ["COL", "USA"])).toContainEqual(
      expect.stringMatching(/celda inesperada "COL" -> "XXX"/),
    );
  });

  it("detecta IDs de país duplicados", () => {
    const matrix = createZeroBilateralMatrix(["COL"]);
    expect(validateBilateralMatrixKeys(matrix, ["COL", "COL"])).toContainEqual(
      expect.stringMatching(/duplicados/),
    );
  });

  it("no confunde propiedades heredadas con filas propias", () => {
    const matrix = createZeroBilateralMatrix(["COL"]);
    expect(validateBilateralMatrixKeys(matrix, ["COL", "toString"])).toContainEqual(
      expect.stringMatching(/falta la fila "toString"/),
    );
  });
});

describe("validateBilateralTradeMatrix", () => {
  it("acepta la matriz cero y rechaza valores negativos", () => {
    const matrix = createZeroBilateralMatrix(["COL", "USA"]);
    expect(validateBilateralTradeMatrix(matrix, ["COL", "USA"])).toEqual([]);

    setBilateral(matrix, "COL", "USA", -1);
    expect(validateBilateralTradeMatrix(matrix, ["COL", "USA"])).toContainEqual(
      expect.stringMatching(/negativo/),
    );
  });

  it("rechaza valores no finitos y diagonal distinta de 0", () => {
    const nonFinite = createZeroBilateralMatrix(["COL", "USA"]);
    setBilateral(nonFinite, "COL", "USA", Number.NaN);
    expect(validateBilateralTradeMatrix(nonFinite, ["COL", "USA"])).toContainEqual(
      expect.stringMatching(/no finito/),
    );

    const diagonal = createZeroBilateralMatrix(["COL", "USA"]);
    setBilateral(diagonal, "COL", "COL", 5);
    expect(validateBilateralTradeMatrix(diagonal, ["COL", "USA"])).toContainEqual(
      expect.stringMatching(/diagonal/),
    );
  });
});

describe("validateTradeFrictionMatrix", () => {
  it("acepta 0 y el límite superior, y rechaza fuera de rango", () => {
    const matrix = createZeroBilateralMatrix(["COL", "USA"]);
    expect(validateTradeFrictionMatrix(matrix, ["COL", "USA"])).toEqual([]);

    setBilateral(matrix, "COL", "USA", MAX_TRADE_FRICTION);
    expect(validateTradeFrictionMatrix(matrix, ["COL", "USA"])).toEqual([]);

    setBilateral(matrix, "COL", "USA", MAX_TRADE_FRICTION + 0.01);
    expect(validateTradeFrictionMatrix(matrix, ["COL", "USA"])).toContainEqual(
      expect.stringMatching(/fuera de \[0, 0.9\]/),
    );

    setBilateral(matrix, "COL", "USA", -0.1);
    expect(validateTradeFrictionMatrix(matrix, ["COL", "USA"])).toContainEqual(
      expect.stringMatching(/fuera de \[0, 0.9\]/),
    );
  });

  it("rechaza fricción de un país consigo mismo", () => {
    const matrix = createZeroBilateralMatrix(["COL", "USA"]);
    setBilateral(matrix, "COL", "COL", 0.2);
    expect(validateTradeFrictionMatrix(matrix, ["COL", "USA"])).toContainEqual(
      expect.stringMatching(/diagonal/),
    );
  });
});

describe("CountryId", () => {
  it("acepta ISO3 en mayúsculas y rechaza otras formas", () => {
    expect(isCountryId("COL")).toBe(true);
    expect(isCountryId("RDM")).toBe(true);
    expect(isCountryId("col")).toBe(false);
    expect(isCountryId("CO")).toBe(false);
    expect(isCountryId("COLX")).toBe(false);
    expect(isCountryId("C0L")).toBe(false);

    expect(assertCountryId("USA")).toBe("USA");
    expect(() => assertCountryId("usa")).toThrow(RangeError);
  });
});

describe("GameStatus y GameOverState", () => {
  it("acepta los estados y desenlaces válidos", () => {
    for (const status of ["playing", "defeat", "milestone_reached"] as const) {
      expect(GameStatusSchema.parse(status)).toBe(status);
    }

    expect(
      GameOverStateSchema.parse({
        status: "defeat",
        reason: "Crisis de deuda soberana.",
        crisisType: "debt",
        tick: 42,
      }),
    ).toEqual({
      status: "defeat",
      reason: "Crisis de deuda soberana.",
      crisisType: "debt",
      tick: 42,
      endTick: 9600,
    });
    expect(GameOverStateSchema.parse({ status: "playing" })).toEqual({
      status: "playing",
      endTick: 9600,
    });
  });

  it("rechaza estados inválidos y campos extra", () => {
    expect(() => GameStatusSchema.parse("win")).toThrow();
    expect(() => GameOverStateSchema.parse({ status: "win" })).toThrow();
    expect(() =>
      GameOverStateSchema.parse({ status: "defeat", crisisType: "unknown" }),
    ).toThrow();
    expect(() => GameOverStateSchema.parse({ status: "defeat", tick: -1 })).toThrow();
    expect(() => GameOverStateSchema.parse({ status: "defeat", tick: 1.5 })).toThrow();
    expect(() =>
      GameOverStateSchema.parse({ status: "playing", extra: true }),
    ).toThrow();
  });
});

describe("contratos de mundo", () => {
  it("createInitialState rellena region y playable desde el perfil", () => {
    for (const [id, profile] of profiles) {
      const { country } = createInitialState(profile);
      expect(country.region, id).toBe(profile.region);
      expect(country.playable, id).toBe(profile.playable);
    }

    expect(createInitialState(rdmProfile).country.playable).toBe(false);
  });

  it("permite construir un WorldState completo y valida sus matrices", () => {
    const col = createInitialState(colProfile).country;
    const rdm = createInitialState(rdmProfile).country;
    const ids = ["COL", "RDM"] as const;

    const world: WorldState = {
      tick: 0,
      year: 2022,
      month: 1,
      week: 1,
      mode: "sandbox",
      difficulty: "standard",
      countryOrder: ids,
      countries: { COL: col, RDM: rdm },
      global: {
        ...INITIAL_GLOBAL_ENVIRONMENT,
        worldGdpBillionsUsd: col.economy.gdpBillionsUsd + rdm.economy.gdpBillionsUsd,
        worldInflationWeighted: 0.03,
        worldTradeBillionsUsd: 0,
        oilSupplyIndex: 100,
        oilDemandIndex: 100,
      },
      bilateralTrade: createZeroBilateralMatrix(ids),
      tradeFrictions: createZeroBilateralMatrix(ids),
      aiMemory: {
        COL: { lastActionTick: 0, lastReasons: [] },
        RDM: { lastActionTick: 0, lastReasons: [] },
      },
      triggeredEvents: [],
      pendingEvents: [],
      resolvedEvents: [],
      interactiveEventCooldowns: {},
      activeTemporaryModifiers: [],
      eventFlags: { COL: [], RDM: [] },
      scheduledChainEvents: [],
      inbox: [],
      inboxCooldowns: {},
      gameStatus: { status: "playing" },
    };

    expect(world.countryOrder).toEqual(["COL", "RDM"]);
    expect(world.countries.COL?.region).toBe(colProfile.region);
    expect(world.mode).toBe("sandbox");
    expect(world.global.globalOilPriceMetric).toBeUndefined();
    expect(validateBilateralTradeMatrix(world.bilateralTrade, ids)).toEqual([]);
    expect(validateTradeFrictionMatrix(world.tradeFrictions, ids)).toEqual([]);
  });

  it("la matriz de los 13 perfiles reales es válida", () => {
    const matrix = createZeroBilateralMatrix(countryIds);
    expect(validateBilateralTradeMatrix(matrix, countryIds)).toEqual([]);
    expect(validateTradeFrictionMatrix(matrix, countryIds)).toEqual([]);
  });
});
