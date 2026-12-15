import { z } from "zod";
import { ENGINE_CONFIG } from "../config/constants";
import {
  CountrySecuritySchema,
  JournalEntrySchema,
  StructuralModifierSchema,
} from "./journal";
import {
  PoliticalFactionsSchema,
  ReformLawSelectionSchema,
  RegimeTypeSchema,
} from "./politicsLaws";
import { ResourceEndowmentsSchema } from "./resources";

/** Tolerancia al comprobar que las participaciones sectoriales suman 1.0. */
const SECTOR_SHARE_SUM_TOLERANCE = 1e-4;

/** Número finito: descarta NaN e Infinity, que romperían los cálculos del motor. */
const finiteNumber = z.number().finite();
/** Proporción o tasa expresada en decimal y acotada a [0, 1]. */
const share = finiteNumber.min(0).max(1);
/** Índice normalizado en [0, 100]. */
const index = finiteNumber.min(0).max(100);
/** Magnitud monetaria en miles de millones USD. */
const amount = finiteNumber.nonnegative();

export const EconomySectorsSchema = z
  .object({
    agriculture: share,
    oilAndMining: share,
    industry: share,
    services: share,
    technology: share,
  })
  .strict()
  .refine(
    (sectors) =>
      Math.abs(
        sectors.agriculture +
          sectors.oilAndMining +
          sectors.industry +
          sectors.services +
          sectors.technology -
          1,
      ) <= SECTOR_SHARE_SUM_TOLERANCE,
    { message: "Las participaciones sectoriales deben sumar 1.0 (tolerancia 1e-4)" },
  );

export const CountryProfileSchema = z
  .object({
    id: z.string().regex(/^[A-Z]{3}$/),
    iso2: z.string().regex(/^[A-Z]{2}$/),
    name: z.string().min(1),
    region: z.string().min(1),
    playable: z.boolean(),
    baselineYear: z.number().int().positive(),
    startDate: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    demographics: z
      .object({
        populationMillions: finiteNumber.positive(),
        populationGrowthRate: finiteNumber,
      })
      .strict(),
    economy: z
      .object({
        gdpBillionsUsd: amount.positive(),
        gdpPerCapitaPppUsd: amount.positive(),
        sectors: EconomySectorsSchema,
        inflationRate: finiteNumber,
        unemploymentRate: share,
        informalityRate: share,
        centralBankRate: finiteNumber,
        exchangeRateIndex: finiteNumber.positive(),
      })
      .strict(),
    fiscal: z
      .object({
        debtBillionsUsd: amount,
        debtToGdpRatio: amount,
        bondYield10y: finiteNumber,
        reservesBillionsUsd: amount,
        creditRating: z.string().min(1),
        creditRatingScore: z
          .number()
          .int()
          .min(ENGINE_CONFIG.fiscal.bestCreditRatingScore)
          .max(ENGINE_CONFIG.fiscal.worstCreditRatingScore),
        /**
         * Ingresos estructurales no modelados por IRPF/sociedades/IVA federal:
         * contribuciones sociales, impuestos subnacionales y dividendos estatales.
         */
        otherRevenuePctGdp: share.default(0),
        /** Emisor de la divisa de reserva global (amortiguador cambiario en Fase 2). */
        isReserveCurrency: z.boolean().default(false),
        taxRates: z
          .object({
            income: share,
            corporate: share,
            consumption: share,
          })
          .strict(),
        budgetPctGdp: z
          .object({
            infrastructure: share,
            education: share,
            healthAndSocial: share,
            researchAndDev: share,
            defense: share,
            adminAndJustice: share,
          })
          .strict(),
      })
      .strict(),
    trade: z
      .object({
        exportsBillionsUsd: amount,
        importsBillionsUsd: amount,
        avgTariffRate: share,
        oilMiningExportShare: share,
      })
      .strict(),
    infrastructure: z
      .object({
        energy: index,
        transport: index,
        telecom: index,
      })
      .strict(),
    politics: z
      .object({
        socialStability: index,
        governmentApproval: index,
        startingSituation: z.string().min(1),
      })
      .strict(),
    regimeType: RegimeTypeSchema.default("democracy"),
    hasUpperChamber: z.boolean().default(false),
    electionIntervalWeeks: z.number().int().nonnegative().default(192),
    factions: PoliticalFactionsSchema,
    initialLaws: ReformLawSelectionSchema,
    initialResourceEndowments: ResourceEndowmentsSchema,
    security: CountrySecuritySchema.default({
      securityIndex: 65,
      internalConflictSeverity: 0,
    }),
    structuralModifiers: z.array(StructuralModifierSchema).default([]),
    journalEntries: z.array(JournalEntrySchema).default([]),
    dataNotes: z.array(z.string()),
  })
  .strict();

export type CountryProfile = z.infer<typeof CountryProfileSchema>;
