/**
 * Central registry of every calibratable coefficient used by the engine.
 * Values are Phase 1 starting points and are tuned in Task 5.3; systems must
 * read them from here instead of hardcoding numbers in formulas.
 */
export const ENGINE_CONFIG = {
  time: {
    monthsPerYear: 12,
  },

  infrastructure: {
    /** Index points lost each month with zero public investment. */
    monthlyDepreciation: { energy: 0.15, transport: 0.12, telecom: 0.18 },
    /**
     * Index points gained per unit of annual infrastructure spending as a
     * share of GDP, before corruption and diminishing-returns penalties.
     */
    spendingEfficiency: { energy: 22, transport: 18, telecom: 15 },
    corruptionPenaltyDivisor: 200,
    diminishingReturnsScale: 120,
    minIndex: 0,
    maxIndex: 100,
    /** Weighted infrastructure below this level signals a bottleneck. */
    bottleneckThreshold: 50,
  },

  investmentClimate: {
    /** Weights must sum to 1. */
    weights: {
      socialStability: 0.25,
      infrastructure: 0.25,
      corporateTax: 0.2,
      countryRisk: 0.15,
      educationAndRd: 0.15,
    },
    /** corporateTax * scale maps a decimal rate onto the 0-100 index. */
    corporateTaxScale: 200,
    /** bondYield10y * scale maps a decimal yield onto the 0-100 risk index. */
    bondYieldScale: 500,
    /** (education + researchAndDev) * scale maps annual % of GDP onto 0-100. */
    educationAndRdScale: 1000,
    /** Share of the freshly computed target applied each month. */
    monthlyInertia: 0.25,
    minIndex: 0,
    maxIndex: 100,
  },

  economy: {
    /**
     * Monthly growth per unit of standardised driver: sector growth is
     * `annualToMonthlyRate(baseGrowthAnnual) + sensitivityScale * sum(beta_i * signal_i)`.
     * Each signal is roughly in `[-1, 1]` around its neutral value.
     */
    sensitivityScale: 0.000235,
    /** Monthly growth bounds that keep sector GDP finite and positive. */
    minMonthlyGrowth: -0.15,
    maxMonthlyGrowth: 0.15,
    /** Neutral value of each driver: the point that contributes zero growth. */
    neutral: {
      investmentClimate: 50,
      infrastructure: 50,
      realRate: 0,
      oilPriceIndex: 100,
      informalityRate: 0.3,
      inflationRate: 0.03,
      unemploymentRate: 0.08,
      educationAndRd: 0.05,
      socialStability: 50,
    },
    /** Driver units per standard signal (1 signal = span away from neutral). */
    span: {
      investmentClimate: 50,
      infrastructure: 50,
      realRate: 0.05,
      oilPriceIndex: 100,
      informalityRate: 0.3,
      inflationRate: 0.03,
      unemploymentRate: 0.08,
      educationAndRd: 0.05,
      socialStability: 50,
    },
    /** Signals are clamped to this many standard deviations. */
    signalBound: 2,
    sectors: {
      agriculture: {
        baseGrowthAnnual: 0.02,
        betaInvestment: 2.5,
        betaInfrastructure: 0.4,
        betaRealRate: 0.15,
        betaOilPrice: 0,
        betaInformality: 0,
        betaStability: 0.5,
        betaInflation: 0,
        betaUnemployment: 0,
        betaEducationAndRd: 0,
        infrastructureWeights: { energy: 0.2, transport: 0.7, telecom: 0.1 },
      },
      oilAndMining: {
        baseGrowthAnnual: 0.015,
        betaInvestment: 5,
        betaInfrastructure: 0.7,
        betaRealRate: 0.25,
        betaOilPrice: 0.15,
        betaInformality: 0,
        betaStability: 0,
        betaInflation: 0,
        betaUnemployment: 0,
        betaEducationAndRd: 0,
        infrastructureWeights: { energy: 0.5, transport: 0.4, telecom: 0.1 },
      },
      industry: {
        baseGrowthAnnual: 0.02,
        betaInvestment: 3.5,
        betaInfrastructure: 0.6,
        betaRealRate: 0.6,
        /** El encarecimiento energético frena la industria. */
        betaOilPrice: -0.02,
        betaInformality: 0,
        betaStability: 0,
        betaInflation: 0,
        betaUnemployment: 0,
        betaEducationAndRd: 0,
        infrastructureWeights: { energy: 0.5, transport: 0.35, telecom: 0.15 },
      },
      services: {
        baseGrowthAnnual: 0.025,
        betaInvestment: 2,
        betaInfrastructure: 0.35,
        betaRealRate: 0.3,
        betaOilPrice: 0,
        betaInformality: 0.05,
        betaStability: 0,
        betaInflation: 0.3,
        betaUnemployment: 0.3,
        betaEducationAndRd: 0,
        infrastructureWeights: { energy: 0.15, transport: 0.35, telecom: 0.5 },
      },
      technology: {
        baseGrowthAnnual: 0.04,
        betaInvestment: 4,
        betaInfrastructure: 0.5,
        betaRealRate: 0.2,
        betaOilPrice: 0,
        betaInformality: 0.4,
        betaStability: 0,
        betaInflation: 0,
        betaUnemployment: 0,
        betaEducationAndRd: 1,
        infrastructureWeights: { energy: 0.2, transport: 0.1, telecom: 0.7 },
      },
    },
  },

  labor: {
    okunCoefficient: 0.35,
    unemploymentMin: 0.015,
    unemploymentMax: 0.45,
    informalityMin: 0.02,
    informalityMax: 0.85,
    /** Neutral direct-tax burden (income + corporate) for informality. */
    directTaxNeutralThreshold: 0.3,
    informalityTaxSensitivity: 0.02,
    informalityFormalGrowthSensitivity: 0.3,
    informalityInstitutionalSpendingSensitivity: 0.1,
  },

  fiscal: {
    /** Formal base = GDP * (1 - discount * informality). */
    formalBaseInformalityDiscount: 0.85,
    revenueWeights: { income: 0.85, corporate: 0.35, consumption: 0.35 },
    extractiveRevenueRate: 0.45,
    debtPremiumThreshold: 0.6,
    debtPremiumCoefficient: 0.0015,
    inflationPassThrough: 0.1,
    deficitPremiumThreshold: 0.06,
    deficitPremiumCoefficient: 0.15,
    yieldSmoothing: 0.25,
    minDebtBillions: 0,
    /** Credit rating scale: 1 = AAA (best) to 18 = CCC (worst). */
    bestCreditRatingScore: 1,
    worstCreditRatingScore: 18,
  },

  trade: {
    exportDemandElasticity: 0.8,
    exportExchangeRateElasticity: 0.35,
    exportOilPriceElasticity: 0.2,
    importGdpElasticity: 0.9,
    importTariffElasticity: 0.5,
    exchangeRateAdjustment: 1.5,
    reservesWarningThreshold: 0.1,
    depreciationAcceleration: 1.5,
    /**
     * Amortiguador del ajuste cambiario para divisas de reserva: multiplica la
     * deriva de mercado (balanza + tasa real + reservas) para que el USD no se
     * deprecie sin límite con un déficit comercial estructural.
     */
    reserveCurrencyAdjustmentBuffer: 0.05,
    /**
     * Velocidad anual de reversión del índice cambiario hacia su ancla base
     * (100 = enero 2022). Suave para no impedir una depreciación real de mercado.
     */
    pppReversionRate: 0.6,
    /** Inflación anual de referencia global para el diferencial nominal. */
    globalInflationAnchor: 0.02,
    /** Sensibilidad del índice al diferencial de inflación anual frente al ancla global. */
    inflationDriftSensitivity: 0.5,
    /** Influjo anual de capital como fracción del PIB por unidad de diferencial real. */
    capitalAccountSensitivity: 0.05,
    /** Arancel promedio neutral: por encima frena importaciones, por debajo las impulsa. */
    tariffNeutralRate: 0.03,
  },

  worldTrade: {
    /** Monthly pass-through of the importer's GDP growth to each bilateral flow. */
    partnerDemandElasticity: 0.9,
    /** Sensitivity of the flow to the relative exchange-rate competitiveness. */
    exchangeCompetitivenessElasticity: 0.35,
    /** Oil-price sensitivity weighted by the exporter's extractive export share. */
    oilPriceElasticity: 0.2,
    /** Monthly pass-through of the importer's tariff gap over the neutral rate. */
    tariffBarrierElasticity: 0.5,
    /** Monthly pass-through of the bilateral friction (sanctions, embargoes). */
    frictionBarrierElasticity: 1,
    /** Annual speed of convergence toward the structural gravity target. */
    structuralAnchorRate: 0.25,
    /** Annual speed at which level effects (exchange, oil, tariffs) converge. */
    levelEffectsRate: 1,
  },

  inflation: {
    /**
     * `inflationRate` es interanual, así que la inercia mensual es alta pero
     * reacciona a las presiones: `0.997` mensual equivale a ~0.965 de
     * persistencia anual. `inertiaWeight + pressureWeight` suma 1.0; el freno
     * monetario usa su propio coeficiente para no anular la persistencia.
     */
    inertiaWeight: 0.997,
    pressureWeight: 0.003,
    /** Tasa real negativa alimenta la inflación; positiva la frena. */
    monetaryBrake: 1.5,
    demandGdpSensitivity: 1.2,
    demandUnemploymentSensitivity: 0.4,
    energyBottleneckSensitivity: 0.03,
    oilPricePassThrough: 0.8,
    /** El pass-through alto hace visible el efecto del tipo de cambio en 120 meses. */
    exchangePassThrough: 0.5,
    minRate: -0.05,
    maxRate: 3,
  },

  worldTradeInit: {
    /**
     * Afinidad comercial entre regiones. La misma región y los vecinos
     * geográficos comercian más que pares lejanos; "Global" y cualquier
     * región desconocida usan `neutralAffinity`.
     */
    sameRegionAffinity: 1.8,
    neutralAffinity: 1,
    neutralRegion: "Global",
    knownRegions: [
      "Sudamérica",
      "Norteamérica",
      "Europa",
      "Eurasia",
      "Asia Oriental",
      "Medio Oriente",
    ],
    regionalAffinities: [
      { regionA: "Norteamérica", regionB: "Sudamérica", affinity: 1.4 },
      { regionA: "Europa", regionB: "Eurasia", affinity: 1.5 },
      { regionA: "Europa", regionB: "Medio Oriente", affinity: 1.3 },
      { regionA: "Asia Oriental", regionB: "Eurasia", affinity: 1.3 },
      { regionA: "Asia Oriental", regionB: "Medio Oriente", affinity: 1.15 },
      { regionA: "Sudamérica", regionB: "Europa", affinity: 1.1 },
    ],
    /**
     * Fracción del comercio jugable que se asigna a pares jugables. El resto
     * pasa por las entidades no jugables (residuales), que absorben el
     * desbalance y hacen factible la diagonal cero con los totales del mundo.
     */
    intraPlayableTradeShare: 0.5,
    maxIterations: 200,
    tolerance: 1e-8,
  },

  globalMarkets: {
    /** Peso mensual del objetivo en la tasa libre de riesgo. */
    riskFreeRateSmoothingMonthly: 0.25,
    riskFreeRateMin: 0,
    riskFreeRateMax: 1,
    /** Peso mensual del objetivo en el crecimiento de la demanda global. */
    demandGrowthSmoothingMonthly: 0.35,
    demandGrowthMinAnnual: -0.15,
    demandGrowthMaxAnnual: 0.15,
    /** Base de los índices de petróleo y cotas de seguridad. */
    oilPriceBase: 100,
    oilPriceMin: 35,
    oilPriceMax: 300,
    oilDemandMin: 25,
    oilDemandMax: 400,
    oilSupplyMin: 25,
    oilSupplyMax: 400,
    /** Participaciones sectoriales de referencia (media mundial aproximada). */
    oilIndustryShareAnchor: 0.22,
    oilMiningShareAnchor: 0.052,
    /** Sensibilidad de la demanda al crecimiento del PIB y al peso industrial. */
    oilDemandGdpSensitivity: 2,
    oilDemandIndustrySensitivity: 0.5,
    oilDemandSmoothingMonthly: 0.35,
    /** Sensibilidad de la oferta al peso del sector extractivo. */
    oilSupplyShareSensitivity: 0.8,
    oilSupplySmoothingMonthly: 0.25,
    /** Reversión mensual del precio hacia la base de capacidad. */
    oilPriceReversionMonthly: 0.02,
    /** Velocidad mensual con que el precio se acerca al equilibrio fundamental. */
    oilPriceAdjustmentMonthly: 0.15,
    /** Cota del multiplicador de shock de eventos (0 = desplome total). */
    oilShockMultiplierMin: 0,
    oilShockMultiplierMax: 10,
    /** Amplitud máxima del shock estocástico mensual (10%). */
    oilStochasticDeltaMax: 0.1,
  },

  events: {
    /** Límites de seguridad al aplicar efectos de eventos sobre índices. */
    minIndex: 0,
    maxIndex: 100,
    /** Participaciones del PIB (p. ej. gasto en defensa) en [0, 1]. */
    minShare: 0,
    maxShare: 1,
    /** El índice de tipo de cambio debe permanecer positivo. */
    exchangeRateIndexMin: 0.01,
    /** El rendimiento del bono a 10 años no puede ser negativo. */
    minBondYield: 0,
  },

  stochastic: {
    /** Interruptor global de los micro-shocks pseudoaleatorios. */
    enabled: true,
    /** Amplitud mensual del shock uniforme del precio del petróleo (decimal). */
    oilPriceAmplitude: 0.03,
    /** Amplitud del micro-shock mensual de crecimiento por sector (decimal). */
    sectorGrowthAmplitude: 0.002,
    /** Amplitud del shock anual del crecimiento de la demanda global (decimal). */
    demandGrowthAmplitude: 0.005,
  },

  politics: {
    approval: {
      gdpPerCapitaGrowthWeight: 0.5,
      inflationThreshold: 0.03,
      inflationWeight: 0.3,
      unemploymentWeight: 0.4,
      taxChangeWeight: 0.5,
      socialSpendingWeight: 0.2,
    },
    stability: {
      /** Share of the previous month's value retained (high = strong inertia). */
      monthlyInertia: 0.9,
      approvalThreshold: 30,
      /** Peso del déficit de aprobación; menor que 1 para recuperar sin saltos. */
      approvalShortfallWeight: 0.5,
      /** Aprobación desde la que la macro estable empieza a reconstruir estabilidad. */
      healthyApprovalThreshold: 45,
      /** Puntos de índice por punto de aprobación sobre el umbral saludable. */
      healthyApprovalRecoveryWeight: 0.02,
      inflationThreshold: 0.15,
      unemploymentThreshold: 0.15,
      /** Puntos de índice por punto porcentual de gasto público anual (en doceavos). */
      publicSpendingWeight: 1,
    },
    minIndex: 0,
    maxIndex: 100,
  },
} as const;

export type EngineConfig = typeof ENGINE_CONFIG;
