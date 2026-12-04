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
import { createInitialState } from "../src/core/initState";
import { createRng } from "../src/core/rng";
import { runSimulation } from "../src/core/runner";
import { step } from "../src/core/step";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import type { SingleCountryWorldState } from "../src/schema/simulationState";

const WEEKS = 480;
const SEED = "test-123";
const SECTOR_SHARE_TOLERANCE = 1e-4;

const PROFILES = [ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA]
  .map((raw) => CountryProfileSchema.parse(raw))
  .filter((profile) => profile.playable);

/** Recorre todo el estado y exige números finitos (sin NaN ni ±Infinity). */
function expectAllNumbersFinite(value: unknown, path: string): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `${path} no es finito: ${value}`).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => expectAllNumbersFinite(item, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      expectAllNumbersFinite(item, `${path}.${key}`);
    }
  }
}

function expectStateInvariants(state: SingleCountryWorldState): void {
  const label = `${state.country.id} tick ${state.tick}`;
  expectAllNumbersFinite(state, label);

  const { country } = state;
  expect(country.economy.gdpBillionsUsd, `${label}.gdpBillionsUsd`).toBeGreaterThan(0);
  expect(country.demographics.populationMillions, `${label}.populationMillions`).toBeGreaterThan(
    0,
  );
  expect(country.fiscal.debtBillionsUsd, `${label}.debtBillionsUsd`).toBeGreaterThanOrEqual(0);
  expect(
    country.fiscal.reservesBillionsUsd,
    `${label}.reservesBillionsUsd`,
  ).toBeGreaterThanOrEqual(0);

  const sectors = country.economy.sectors;
  const sectorSum =
    sectors.agriculture +
    sectors.oilAndMining +
    sectors.industry +
    sectors.services +
    sectors.technology;
  expect(Math.abs(sectorSum - 1), `${label}.sectorShareSum`).toBeLessThanOrEqual(
    SECTOR_SHARE_TOLERANCE,
  );

  const boundedIndexes = {
    energy: country.infrastructure.energy,
    transport: country.infrastructure.transport,
    telecom: country.infrastructure.telecom,
    investmentClimate: country.investmentClimate,
    governmentApproval: country.politics.governmentApproval,
    socialStability: country.politics.socialStability,
  };
  for (const [name, index] of Object.entries(boundedIndexes)) {
    expect(index, `${label}.${name}`).toBeGreaterThanOrEqual(0);
    expect(index, `${label}.${name}`).toBeLessThanOrEqual(100);
  }
}

/** Simula las 480 semanas (10 años) recogiendo el estado de cada tick, sin intervención. */
function simulateAllTicks(profile: CountryProfile): SingleCountryWorldState[] {
  const rng = createRng(SEED);
  let state = createInitialState(profile);
  const states = [state];
  for (let tick = 0; tick < WEEKS; tick += 1) {
    state = step(state, {}, rng).state;
    states.push(state);
  }
  return states;
}

describe("invariantes sobre los países jugables", () => {
  it("encuentra exactamente los 12 perfiles jugables", () => {
    expect(PROFILES).toHaveLength(12);
    expect(PROFILES.every((profile) => profile.playable)).toBe(true);
  });

  for (const profile of PROFILES) {
    describe(profile.id, () => {
      it(`mantiene los invariantes durante ${WEEKS} ticks`, () => {
        const states = simulateAllTicks(profile);

        expect(states).toHaveLength(WEEKS + 1);
        for (const state of states) {
          expectStateInvariants(state);
        }
      });

      it("es determinista con la misma semilla", () => {
        const first = runSimulation(profile, { months: WEEKS, seed: SEED });
        const second = runSimulation(profile, { months: WEEKS, seed: SEED });

        expect(first).toEqual(second);
      });
    });
  }
});
