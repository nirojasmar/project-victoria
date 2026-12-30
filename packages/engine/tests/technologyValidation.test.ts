import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  RAW_DYNAMIC_EVENTS,
  RAW_MACRO_REFORMS,
  RAW_MEGAPROJECTS,
  RAW_TECH_ERAS_1_2,
  RAW_UNIQUE_MEGAPROJECTS,
} from "@victoria/data";
import {
  CountryTechnologyStateSchema,
  TECH_BRANCHES,
  TechCatalogSchema,
  TechDefinitionSchema,
  TechDrawWeightSchema,
  validateTechCatalog,
  validateTechReferences,
} from "../src/schema/technology";

const catalog = TechCatalogSchema.parse(RAW_TECH_ERAS_1_2);

describe("Capa 2 — Ola 2 — Catálogo Científico Híbrido Era I–II (Tarea 2.1)", () => {
  it("valida el catálogo real y mantiene 8 hitos (4 por era) y ≥24 tecnologías emergentes", () => {
    expect(catalog.length).toBeGreaterThanOrEqual(32);
    expect(new Set(catalog.map((technology) => technology.id)).size).toBe(catalog.length);

    const milestones = catalog.filter((technology) => technology.nodeType === "milestone");
    expect(milestones).toHaveLength(8);
    expect(milestones.filter((technology) => technology.era === 1)).toHaveLength(4);
    expect(milestones.filter((technology) => technology.era === 2)).toHaveLength(4);

    const emergents = catalog.filter((technology) => technology.nodeType === "emergent");
    expect(emergents.length).toBeGreaterThanOrEqual(24);

    for (const branch of TECH_BRANCHES) {
      expect(emergents.filter((technology) => technology.branch === branch).length).toBeGreaterThanOrEqual(8);
      for (const era of [1, 2] as const) {
        expect(
          emergents.filter(
            (technology) => technology.branch === branch && technology.era === era,
          ).length,
        ).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it("todas las referencias de desbloqueo existen en los catálogos de datos", () => {
    const references = {
      lawIds: RAW_MACRO_REFORMS.map((law) => law.id),
      uniqueMegaprojectIds: RAW_UNIQUE_MEGAPROJECTS.map((project) => project.id),
      megaprojectIds: RAW_MEGAPROJECTS.map((project) => project.id),
      eventIds: RAW_DYNAMIC_EVENTS.events.map((event) => event.id),
    };

    expect(validateTechReferences(catalog, references)).toEqual([]);
  });

  it("cubre el 100% de requiredTechId de unique_megaprojects.json de forma bidireccional", () => {
    const techById = new Map(catalog.map((technology) => [technology.id, technology] as const));
    const uniqueById = new Map(
      RAW_UNIQUE_MEGAPROJECTS.map((project) => [project.id, project] as const),
    );

    for (const project of RAW_UNIQUE_MEGAPROJECTS) {
      if (project.requiredTechId === undefined) continue;
      const technology = techById.get(project.requiredTechId);
      expect(technology, `${project.id}: ${project.requiredTechId}`).toBeDefined();
      expect(
        technology?.unlocksUniqueMegaprojectIds,
        `${project.id}: ${project.requiredTechId}`,
      ).toContain(project.id);
    }

    for (const technology of catalog) {
      for (const projectId of technology.unlocksUniqueMegaprojectIds) {
        const project = uniqueById.get(projectId);
        expect(project, `${technology.id}: ${projectId}`).toBeDefined();
        expect(project?.requiredTechId, `${technology.id}: ${projectId}`).toBe(technology.id);
      }
    }
  });

  it("valida el DAG del catálogo real y rechaza ciclos, prerrequisitos huérfanos y saltos de era", () => {
    expect(validateTechCatalog(catalog)).toEqual([]);

    const firstEraOne = catalog.find(
      (technology) => technology.era === 1 && technology.nodeType === "emergent",
    )!;
    const secondEraOne = catalog.find(
      (technology) =>
        technology.era === 1 &&
        technology.nodeType === "emergent" &&
        technology.id !== firstEraOne.id,
    )!;

    const cyclic = catalog.map((technology) => {
      if (technology.id === firstEraOne.id) {
        return { ...technology, prerequisites: [secondEraOne.id] };
      }
      if (technology.id === secondEraOne.id) {
        return { ...technology, prerequisites: [firstEraOne.id] };
      }
      return technology;
    });
    expect(TechCatalogSchema.safeParse(cyclic).success).toBe(false);

    const orphan = catalog.map((technology) =>
      technology.id === firstEraOne.id
        ? { ...technology, prerequisites: ["tech_e1_no_existe"] }
        : technology,
    );
    expect(TechCatalogSchema.safeParse(orphan).success).toBe(false);

    const eraJump = catalog.map((technology) =>
      technology.id === firstEraOne.id
        ? { ...technology, prerequisites: ["tech_e2_energy_fusion"] }
        : technology,
    );
    expect(TechCatalogSchema.safeParse(eraJump).success).toBe(false);
  });

  it("rechaza referencias inexistentes y entradas no estrictas o con multiplicadores inválidos", () => {
    const first = catalog[0]!;
    expect(
      validateTechReferences([{ ...first, unlocksLawIds: ["ley_inexistente"] }], {
        lawIds: [],
        uniqueMegaprojectIds: [],
        megaprojectIds: [],
        eventIds: [],
      }),
    ).not.toEqual([]);
    expect(TechDefinitionSchema.safeParse({ ...first, extra: true }).success).toBe(false);
    expect(TechDrawWeightSchema.safeParse({ regionTrait: "university_hub", multiplier: 0 }).success).toBe(
      false,
    );
  });

  it("valida el estado runtime de tecnología por país con ramas estrictas", () => {
    const state = CountryTechnologyStateSchema.parse({
      currentEra: 1,
      unlockedTechIds: ["tech_e1_digital_networks"],
      activeResearchByBranch: {
        economy_industry: { techId: "tech_e1_advanced_manufacturing", progressPoints: 12 },
        society_state: null,
        cyber_defense: null,
      },
      offeredChoicesByBranch: {
        economy_industry: ["tech_e1_advanced_manufacturing"],
        society_state: [],
        cyber_defense: [],
      },
      sciencePointsPerWeek: 15,
      espionageBonusByTechId: { tech_e1_cyber_defense: 0.05 },
    });

    expect(state.currentEra).toBe(1);
    expect(state.activeResearchByBranch.economy_industry?.progressPoints).toBe(12);
    expect(CountryTechnologyStateSchema.safeParse({ ...state, extra: true }).success).toBe(false);
    expect(
      CountryTechnologyStateSchema.safeParse({
        ...state,
        activeResearchByBranch: {
          economy_industry: null,
          society_state: null,
        },
      }).success,
    ).toBe(false);
  });

  it("no introduce importaciones ni APIs impuras en el esquema", () => {
    const source = readFileSync(
      new URL("../src/schema/technology.ts", import.meta.url),
      "utf8",
    );
    const imports = [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((match) => match[1]!);
    expect(imports.sort()).toEqual(
      ["zod", "./discretePolicies", "./regions", "./uniqueMegaprojects"].sort(),
    );
    expect(source).not.toMatch(/Math\.random|Date\.now|new Date|setTimeout|process\./);
  });
});
