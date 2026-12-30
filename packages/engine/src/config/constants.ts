/**
 * Central registry of every calibratable coefficient used by the engine.
 * Values are Phase 1 starting points and are tuned in Task 5.3; systems must
 * read them from here instead of hardcoding numbers in formulas.
 */
export const ENGINE_CONFIG = {
  time: {
    weeksPerMonth: 4,
    monthsPerYear: 12,
    ticksPerYear: 48,
  },

  gameStatus: {
    /**
     * Semanas que una crisis letal debe permanecer activa para provocar la
     * derrota (× dificultad). Con `crises.activePersistenceWeeks = 3`, la
     * derrota llega 16 semanas después del primer aviso crítico en `standard`.
     */
    maxCrisisWeeksBeforeDefeat: 14,
    /** Hito de 10 años: 10 × ticksPerYear. */
    milestoneTicks: 480,
  },

  global: {
    /**
     * Ancla neutral de la tasa libre de riesgo. El emisor de divisa de reserva
     * calcula su bono contra esta base fija (más sus primas), no contra la tasa
     * global, para que la retroalimentación bono → tasa global no diverja.
     */
    defaultRiskFreeRate: 0.015,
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

  regions: {
    minIndex: 0,
    maxIndex: 100,
    /** Evolución semanal de `privateDevelopment` hacia su equilibrio. */
    development: {
      monthlyInertia: 0.72,
      neutralTarget: 50,
      neutralInvestmentClimate: 50,
      investmentClimateWeight: 0.45,
      orderLowThreshold: 45,
      orderLowPenaltyPerPoint: 0.6,
      taxLevelEquilibriumDelta: {
        minimal: 6,
        low: 3,
        standard: 0,
        high: -4,
        extreme: -10,
      },
      taxLevelSpeedMultiplier: {
        minimal: 1.12,
        low: 1.06,
        standard: 1,
        high: 0.92,
        extreme: 0.8,
      },
      /** Convierte `(privateDevSpeedMultiplier - 1)` de la ley de mercado en puntos de equilibrio. */
      marketFrameworkEquilibriumScale: 30,
      defaultMarketFrameworkSpeedMultiplier: 1,
      maxSpeedMultiplier: 1.6,
      traitBonuses: {
        deep_water_port: 6,
        energy_basin: 3,
        university_hub: 6,
        border_corridor: 3,
        conflict_zone: -8,
        industrial_heartland: 5,
        agricultural_belt: 2,
        financial_center: 7,
      },
    },
    /** Evolución semanal de `regionalOrder` hacia su equilibrio. */
    order: {
      monthlyInertia: 0.68,
      neutralTarget: 50,
      stabilityNeutral: 50,
      stabilitySpan: 50,
      stabilitySensitivity: 8,
      unemploymentNeutral: 0.08,
      unemploymentSpan: 0.06,
      unemploymentSensitivity: 8,
      signalBound: 2,
      budgetLevelDelta: {
        austerity: -12,
        maintenance: 0,
        expansion: 10,
        national_priority: 18,
      },
      securityRuleOfLawDelta: {
        security_rights_based: 2,
        security_integral: 5,
        security_state_of_exception: 10,
      },
      defaultSecurityRuleOfLawDelta: 0,
      traitBonuses: {
        deep_water_port: 2,
        energy_basin: 1,
        university_hub: 3,
        border_corridor: -3,
        conflict_zone: -12,
        industrial_heartland: 2,
        agricultural_belt: 0,
        financial_center: 2,
      },
    },
    /** Umbrales de ascenso automático de Tier (1→2→3→4→5). */
    tierThresholds: {
      2: { minPrivateDevelopment: 55, minInfrastructure: 45, minYear: 0, requiredWeeks: 8 },
      3: { minPrivateDevelopment: 68, minInfrastructure: 55, minYear: 2015, requiredWeeks: 16 },
      4: { minPrivateDevelopment: 80, minInfrastructure: 65, minYear: 2050, requiredWeeks: 24 },
      5: { minPrivateDevelopment: 90, minInfrastructure: 75, minYear: 2110, requiredWeeks: 32 },
    },
    maxTier: 5,
    /** Puntos porcentuales de `tierProgress` que duplican la velocidad de ascenso. */
    tierProgressScale: 100,
    /** Acoplamiento Ciudad → País (índice de seguridad y bonos de infraestructura). */
    aggregation: {
      neutralRegionalOrder: 50,
      securityOrderSensitivity: 0.45,
      securityMegaprojectSensitivity: 0.5,
      infrastructureDevelopmentNeutral: 50,
      infrastructureDevelopmentSpan: 50,
      infrastructureDevelopmentSignalBound: 2,
      tierInfrastructureBonusPerTier: 2,
      infrastructureDevelopmentWeeklySensitivity: {
        energy: 0.05,
        transport: 0.08,
        telecom: 0.08,
      },
    },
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
    /**
     * Puntos de clima de inversión por punto de índice de seguridad respecto
     * del nivel neutro. Los efectos de los modificadores estructurales se
     * suman directamente como puntos de índice (magnitud ya calibrada).
     */
    securityWeight: 0.1,
    neutralSecurityIndex: 60,
    /** Share of the freshly computed target applied each month. */
    monthlyInertia: 0.25,
    minIndex: 0,
    maxIndex: 100,
  },

  economy: {
    /**
     * Weekly growth per unit of standardised driver: sector growth is
     * `annualToWeeklyRate(baseGrowthAnnual) + sensitivityScale * sum(beta_i * signal_i)`
     * (with `sensitivityScale` scaled down by `weeksPerMonth` from its monthly value).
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
    /**
     * Efecto del índice de seguridad sobre el crecimiento: tasa anual por
     * punto de índice respecto del neutro (0.00005 = 0.005% anual por punto).
     */
    security: {
      neutralIndex: 60,
      growthAnnualSensitivity: 0.00005,
    },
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

  resources: {
    /** Cotas de seguridad del precio global (índice base 100). */
    priceMin: 40,
    priceMax: 250,
    /** Capacidad instalada inicial = PIB sectorial padre × dotación × esta constante. */
    initialCapacityPerSectorGdp: 0.4,
    profitability: {
      /** Peso del costo de la receta de insumos sobre el precio de venta. */
      inputCostWeight: 0.5,
      /** Margen neutral del productor en puntos de índice. */
      neutralMargin: 0,
      marginSpan: 100,
      signalBound: 2,
    },
    production: {
      /** Utilización objetivo de la capacidad instalada. */
      utilization: 0.85,
      /** Penalización de eficiencia por fracción de insumos no cubierta (calibrada a 480 semanas). */
      shortagePenaltyStrength: 0.2,
      minEfficiency: 0.2,
    },
    demand: {
      /** Crecimiento anual base de la demanda interna de cada recurso. */
      baseGrowthAnnual: 0.02,
      /**
       * Peso del piso de demanda derivado de recetas locales de recursos
       * avanzados. Calibrado para no alterar los precios base cuando el
       * insumo se produce domésticamente y activar demanda de importación
       * cuando el país carece de producción propia del insumo.
       */
      recipeInputDemandWeight: 0.01,
    },
    capacityGrowth: {
      /** Crecimiento anual base de la capacidad instalada. */
      baseGrowthAnnual: 0.01,
      profitabilitySensitivity: 0.0005,
      investmentClimateSensitivity: 0.0004,
      infrastructureSensitivity: 0.0004,
      /** Crecimiento semanal por punto de subsidio (fracción del PIB). */
      subsidySensitivity: 0.02,
      regulatoryWeekly: {
        restrict: -0.001,
        neutral: 0,
        promote: 0.001,
      },
      neutralInvestmentClimate: 50,
      investmentClimateSpan: 50,
      neutralInfrastructure: 50,
      infrastructureSpan: 50,
      signalBound: 2,
      /** Límites semanales de crecimiento/decrecimiento de la capacidad. */
      minWeeklyGrowth: -0.006,
      maxWeeklyGrowth: 0.006,
    },
    sectorProductivity: {
      neutral: 1,
      sensitivity: 0.5,
      min: 0.5,
      max: 1.5,
      /** Pesos de salud de recursos por sector; cada fila suma 1. */
      resourceWeights: {
        agriculture: { food: 0.5, energy: 0.2, machinery: 0.15, materials: 0.1, pharma: 0.05 },
        oilAndMining: { energy: 0.45, minerals: 0.4, machinery: 0.15 },
        industry: {
          materials: 0.3,
          machinery: 0.25,
          energy: 0.2,
          minerals: 0.15,
          electronics: 0.1,
        },
        services: {
          energy: 0.35,
          electronics: 0.25,
          materials: 0.15,
          machinery: 0.15,
          food: 0.1,
        },
        technology: {
          electronics: 0.35,
          machinery: 0.2,
          pharma: 0.2,
          energy: 0.15,
          materials: 0.1,
        },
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
    /** Techo soberano de deuda/PIB: dispara reestructuración y acota el acumulador a 9.600 ticks. */
    maxDebtToGdpRatio: 5,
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

  worldResourceTrade: {
    /** Fracción de la oferta/demanda mundial que se intercambia bilateralmente. */
    tradeOpennessShare: 0.25,
    /** Peso de la afinidad comercial previa frente al reparto uniforme. */
    affinityWeight: 0.75,
    /** Penalizaciones multiplicativas por arancel promedio, arancel específico y fricción. */
    avgTariffPenalty: 1.2,
    resourceTariffPenalty: 1.5,
    frictionPenalty: 1,
    minTradeWeight: 0.05,
    /** Dinámica semanal del precio global de cada recurso (índice base 100). */
    priceBase: 100,
    priceAdjustmentSensitivity: 0.02,
    priceReversionWeekly: 0.01,
    priceMin: 40,
    priceMax: 250,
    economyChannel: {
      /** Sensibilidad semanal del crecimiento a la presión de costos importados. */
      inputCostSensitivity: 0.0001,
      /** Sensibilidad semanal del crecimiento a la contracción de insumos importados. */
      inputContractionSensitivity: 0.001,
      /**
       * Sensibilidad semanal del crecimiento a la productividad de recursos.
       * Se aplica de forma aditiva sobre `(multiplicador - 1)` para que el
       * signo sea coherente aunque el crecimiento base sea negativo.
       */
      productivityGrowthSensitivity: 0.001,
      /** Sensibilidad semanal del crecimiento a aranceles/fricciones sobre exportaciones. */
      exportDemandSensitivity: 0.015,
      /** Techo de exposición exportadora sectorial (valor exportado / PIB sectorial). */
      maxSectorExportExposure: 2,
    },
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
    /** El pass-through alto hace visible el efecto del tipo de cambio en 10 años (480 semanas). */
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
    /** Participaciones sectoriales de referencia (media mundial Año 2000). */
    oilIndustryShareAnchor: 0.2466,
    oilMiningShareAnchor: 0.036,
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
    /** Participaciones del PIB (p. ej. gasto en defensa) en [0, 1]. */
    minShare: 0,
    maxShare: 1,
    /** El índice de tipo de cambio debe permanecer positivo. */
    exchangeRateIndexMin: 0.01,
    /** El rendimiento del bono a 10 años no puede ser negativo. */
    minBondYield: 0,
  },

  interactiveEvents: {
    /** Máximo de eventos interactivos simultáneos pendientes para el jugador. */
    maxPendingEvents: 3,
    /** Máximo de eventos resueltos que se conservan en el estado del mundo. */
    maxResolvedEvents: 60,
    /** Máximo de eventos nuevos por país y tick (jugador e IA). */
    maxNewEventsPerCountryPerTick: 1,
    /** Semanas mínimas entre dos eventos interactivos del mismo país. */
    minWeeksBetweenEvents: 8,
    /** Peso base de un evento que no declara `weight` explícito. */
    defaultEventWeight: 1,
    /** Ventana (semanas) para penalizar eventos disparados recientemente. */
    recencyWindowWeeks: 96,
    /** Factor multiplicador del peso de un evento visto dentro de la ventana. */
    recencyPenaltyFactor: 0.35,
    /** Bono máximo (fracción) a outcomes favorables según `modifierSource`. */
    outcomeModifierBonusMax: 1,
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

  legislation: {
    /** Apoyo base (0-100) de cada facción antes de modular por ideología y contexto. */
    baseFactionSupportPct: 50,
    /** Puntos máximos que suma o resta la afinidad ideológica con la ley. */
    ideologyWeightPct: 45,
    /** Pesos relativos de los ejes económico e institucional en la distancia. */
    ideologyEconomicWeight: 0.6,
    ideologyInstitutionalWeight: 0.4,
    /** Bono de apoyo de las facciones de la coalición de gobierno. */
    coalitionBonusPct: 8,
    /** Lealtad partidaria neutra y puntos por punto de lealtad respecto del neutro. */
    loyaltyNeutral: 50,
    loyaltyWeightPct: 0.2,
    /** Aprobación de gobierno neutra y puntos por punto de aprobación respecto del neutro. */
    approvalNeutral: 50,
    approvalWeightPct: 0.2,
    /** Puntos por unidad de `ActiveBill.supportBonus` (concesiones/sobornos). */
    supportBonusWeightPct: 100,
    /** Puntos máximos de afinidad pasiva del gabinete con la ley. */
    cabinetAlignmentWeightPct: 5,
    /** Mayoría simple estricta: el apoyo debe superar este share de escaños. */
    majorityThresholdShare: 0.5,
    /** Penalización moderada de aprobación al caer un proyecto en votación. */
    rejectionApprovalPenalty: 3,
    /** Coste menor de aprobación al retirar voluntariamente un proyecto. */
    withdrawApprovalPenalty: 1,
    /** Apoyo adicional (unidad de `supportBonus`) que compra una concesión. */
    concessionSupportBonus: 0.05,
    /** Duración del compromiso temporal asociado a una concesión (semanas). */
    concessionDurationWeeks: 24,
    /** Efectos del modificador temporal que representa la concesión. */
    concessionStabilityEffect: 0.5,
    /** Apoyo adicional (unidad de `supportBonus`) que compra un soborno. */
    bribeSupportBonus: 0.12,
    /** Desembolso fiscal directo de un soborno (miles de millones USD). */
    bribeCostBillionsUsd: 1.5,
    /** Riesgo de escándalo añadido por cada soborno (share 0-1). */
    bribeScandalRiskIncrement: 0.18,
    /** Integridad de gabinete neutra (0-100): por debajo agrava el riesgo. */
    bribeCabinetIntegrityNeutral: 50,
    /** Multiplicador extra de riesgo con integridad mínima. */
    bribeLowIntegrityRiskMultiplier: 1,
    /** Reducción máxima del riesgo con integridad de gabinete alta (share 0-1). */
    bribeHighIntegrityRiskReduction: 0.5,
    /** Multiplicador mínimo de riesgo con integridad de gabinete alta. */
    bribeMinIntegrityRiskMultiplier: 0.25,
    /** Penalización de aprobación cuando estalla un escándalo legislativo. */
    scandalApprovalPenalty: 12,
    /** Penalización de estabilidad cuando estalla un escándalo legislativo. */
    scandalStabilityPenalty: 8,
    /** Probabilidad semanal de erupción por unidad de `scandalRisk`. */
    scandalWeeklyProbabilityScale: 0.35,
    /** Riesgo residual tras la erupción del escándalo. */
    scandalRiskAfterEruption: 0,
    minSupportPct: 0,
    maxSupportPct: 100,
  },

  elections: {
    /** Peso de la aprobación de gobierno en el desempeño electoral. */
    approvalWeight: 0.5,
    /** Sensibilidad a la inflación: exceso sobre el neutro por unidad de span. */
    inflationWeight: 0.35,
    inflationNeutral: 0.03,
    inflationSpan: 0.05,
    /** Sensibilidad al desempleo: exceso sobre el neutro por unidad de span. */
    unemploymentWeight: 0.35,
    unemploymentNeutral: 0.08,
    unemploymentSpan: 0.06,
    /** Sensibilidad al crecimiento anualizado por unidad de span. */
    growthWeight: 0.25,
    growthSpan: 0.05,
    /** Cuánto traslada el desempeño macro al multiplicador de la coalición. */
    governmentSensitivity: 0.2,
    /** Ventaja institucional de la coalición en regímenes híbridos. */
    hybridIncumbencyBias: 0.1,
    /** Penalización del multiplicador de la coalición por escándalo reciente. */
    scandalCoalitionPenalty: 0.2,
    /** Ruido determinista aplicado al peso de cada facción (share). */
    noiseAmplitude: 0.08,
    minCoalitionMultiplier: 0.4,
    maxCoalitionMultiplier: 1.8,
    minSeatShare: 0,
    maxSeatShare: 1,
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
      /**
       * Presión sobre la estabilidad por punto de índice de seguridad
       * respecto del neutro (positiva por encima, negativa por debajo).
       */
      securityWeight: 0.15,
      neutralSecurityIndex: 60,
    },
    minIndex: 0,
    maxIndex: 100,
  },

  security: {
    /** Equilibrio base del índice antes de gasto, contexto social y conflictos. */
    baseIndex: 65,
    /** Retención mensual del índice: comparte la inercia con el resto del motor. */
    monthlyInertia: 0.75,
    /** Suma de gasto (defensa + justicia + educación) que no altera el equilibrio. */
    spendingBaseline: 0.1,
    spendingSpan: 0.05,
    /** Puntos de índice por desviación estándar de cada driver. */
    spendingSensitivity: 10,
    /**
     * Escala de la curva suave del gasto. La señal se aproxima a ±este valor
     * sin alcanzarlo, de modo que el gasto sigue aportando por encima del 20 %
     * del PIB y los incrementos son cada vez menores (rendimientos decrecientes).
     */
    spendingSignalBound: 4,
    stabilityNeutral: 50,
    stabilitySpan: 50,
    stabilitySensitivity: 8,
    unemploymentNeutral: 0.08,
    unemploymentSpan: 0.06,
    unemploymentSensitivity: 10,
    informalityNeutral: 0.3,
    informalitySpan: 0.3,
    informalitySensitivity: 8,
    inflationNeutral: 0.03,
    inflationSpan: 0.05,
    inflationSensitivity: 5,
    /** Puntos de índice perdidos con severidad de conflicto interna = 1. */
    conflictPenalty: 15,
    /** Seguridad a partir de la cual el conflicto interno empieza a reducirse. */
    conflictDecaySecurityThreshold: 45,
    /** Exceso de seguridad sobre el umbral que reduce 1.0 de severidad al año. */
    conflictDecaySpan: 20,
    /** Seguridad por debajo de la cual el conflicto interno puede recrudecer. */
    conflictWorsenSecurityThreshold: 35,
    /** Déficit de seguridad bajo el umbral que añade 1.0 de severidad al año. */
    conflictWorsenSpan: 20,
    /** Señales normalizadas acotadas a ±2 desviaciones. */
    signalBound: 2,
    minIndex: 0,
    maxIndex: 100,
  },

  crises: {
    /** Semanas consecutivas en umbral crítico antes de declarar la crisis activa. */
    activePersistenceWeeks: 3,
    /** Semanas que cede el contador por cada semana sin condiciones de riesgo. */
    recoveryStepWeeks: 1,
    /** Techo del rendimiento soberano tras los saltos de prima de riesgo. */
    maxBondYield: 1,
    minExchangeRateIndex: 1,
    maxExchangeRateIndex: 1000,
    debt: {
      debtToGdpWarningThreshold: 1.4,
      /** Deuda extrema sostenida: 150% del PIB. */
      debtToGdpCriticalThreshold: 1.5,
      bondYieldWarningThreshold: 0.08,
      /** Bono a 10 años alto: 10% anual. */
      bondYieldCriticalThreshold: 0.1,
      /** Deuda alta combinada con déficit primario anualizado extremo también activa. */
      chronicDeficitDebtThreshold: 1.5,
      deficitToGdpWarningThreshold: 0.06,
      /** Déficit primario anualizado extremo: 8% del PIB. */
      deficitToGdpCriticalThreshold: 0.08,
      /** Reestructuración soberana cuando la crisis de deuda se prolonga. */
      restructuring: {
        /** Semanas activas necesarias para reestructurar. */
        minActiveWeeks: 24,
        /** Deuda/PIB mínima para reestructurar. */
        debtToGdpThreshold: 1.6,
        /** Quita parcial sobre el principal de la deuda (0-1). */
        principalHaircutShare: 0.25,
        /** Golpe de aprobación por la pérdida de credibilidad (puntos). */
        approvalPenalty: 8,
        /** Alivio directo del rendimiento soberano (decimal anual). */
        bondYieldRelief: 0.02,
      },
      effects: {
        // El aviso sólo advierte: el desgaste macroeconómico empieza con la crisis activa.
        investmentClimate: { warning: 0, active: 4 },
        socialStability: { warning: 0, active: 1.2 },
        bondYieldPremium: { warning: 0, active: 0.004 },
        /** Salto único de prima de riesgo al pasar a crisis activa. */
        activationBondYieldJump: 0.03,
        gdpGrowthAnnual: { warning: 0, active: -0.06 },
      },
    },
    reserves: {
      importCoverageWarningMonths: 3,
      importCoverageCriticalMonths: 1.5,
      effects: {
        exchangeRateDepreciation: { warning: 0, active: 0.005 },
        /** Depreciación única al declararse la crisis cambiaria. */
        activationExchangeRateJump: 0.06,
        investmentClimate: { warning: 0, active: 3 },
      },
    },
    hyperinflation: {
      inflationWarningThreshold: 0.4,
      inflationCriticalThreshold: 0.6,
      effects: {
        governmentApproval: { warning: 0, active: 2.5 },
        socialStability: { warning: 0, active: 2 },
        gdpGrowthAnnual: { warning: 0, active: -0.1 },
      },
    },
    social: {
      socialStabilityWarningThreshold: 25,
      socialStabilityCriticalThreshold: 20,
      governmentApprovalWarningThreshold: 25,
      governmentApprovalCriticalThreshold: 20,
      effects: {
        investmentClimate: { warning: 0, active: 5 },
        governmentApproval: { warning: 0, active: 0.5 },
        gdpGrowthAnnual: { warning: 0, active: -0.08 },
      },
    },
  },

  inbox: {
    /** Máximo de mensajes conservados en el Buzón (ventana deslizante). */
    maxMessages: 60,
    /** Número de socios comerciales principales analizados por tick. */
    mainPartnerCount: 3,
    /** Contracción anualizada del socio (decimal, ej. 0.02 = -2% anual) que activa una alerta de contagio. */
    partnerContractionThreshold: 0.01,
    /** Caída relativa de exportaciones bilaterales considerada relevante. */
    exportDropThreshold: 0.05,
    /** Subida del arancel medio del socio (decimal) considerada brusca. */
    tariffHikeThreshold: 0.02,
    /** Subida de la tasa de política de un emisor de reserva (decimal). */
    reserveRateHikeThreshold: 0.0025,
    /** Variación de la tasa libre de riesgo global (decimal) considerada relevante. */
    riskFreeRateChangeThreshold: 0.0015,
    /** Variación relativa del precio del petróleo considerada shock. */
    oilShockThreshold: 0.15,
    /** Países afectados mínimos para considerar un evento histórico de impacto global. */
    globalEventMinAffectedCountries: 3,
    /** Cooldown por defecto de avisos generales (semanas). */
    defaultCooldownWeeks: 4,
    /** Cooldown de alertas de crisis (semanas). */
    crisisCooldownWeeks: 8,
    /** Cooldown de objetivos del Journal (semanas). */
    journalCooldownWeeks: 12,
    /** Cooldown de alertas de contagio externo (semanas). */
    foreignImpactCooldownWeeks: 6,
    /** Cooldown del resumen mensual de ministros (semanas). */
    monthlyReportCooldownWeeks: 4,
  },

  ai: {
    /** Ticks semanales entre revisiones ordinarias de política de cada país (12 sem = 1 trimestre). */
    reviewIntervalTicks: 12,
    /** Ticks semanales mínimos entre revisiones de emergencia (4 sem = 1 mes). */
    emergencyIntervalTicks: 4,
    /** Umbral de inflación (decimal) que dispara revisión mensual de emergencia. */
    emergencyInflationThreshold: 0.2,
    /** Déficit anualizado (share del PIB) que dispara revisión de emergencia. */
    emergencyDeficitToGdpThreshold: 0.08,
    /** Reservas por debajo de estos meses de importaciones son críticas. */
    emergencyReservesImportMonths: 2,
    /** Tasa real neutral de largo plazo (decimal). */
    neutralRealRate: 0.005,
    /** Meta de inflación (decimal). */
    inflationTarget: 0.03,
    /** Peso de la brecha de inflación en la regla de Taylor. */
    taylorInflationWeight: 0.5,
    /** Peso de la brecha de desempleo en la regla de Taylor. */
    taylorUnemploymentWeight: 0.5,
    /** Tasa de desempleo neutral (decimal). */
    neutralUnemploymentRate: 0.06,
    /** Ajuste máximo de la tasa de política por revisión ordinaria (decimal). */
    maxRateStepPerReview: 0.015,
    /** Ajuste máximo de la tasa de política por revisión de emergencia (decimal). */
    maxRateStepEmergency: 0.03,
    /** Deuda/PIB a partir de la cual se aplica consolidación fiscal (decimal). */
    solvencyDebtThreshold: 0.9,
    /** Déficit anualizado (share del PIB) que exige consolidación si el bono paga alto. */
    solvencyDeficitThreshold: 0.05,
    /** Rendimiento del bono a 10 años considerado alto (decimal anual). */
    highBondYieldThreshold: 0.12,
    /** Recorte por revisión de una partida de gasto no prioritaria (share del PIB). */
    nonPriorityBudgetCutStep: 0.002,
    /** Piso del gasto no prioritario como share del PIB: la consolidación no lo rebaja. */
    minNonPriorityBudgetPctGdp: 0.02,
    /** Subida por revisión de impuestos durante la consolidación (share). */
    taxHikeStep: 0.005,
    /** Techo de la tasa impositiva que la IA alcanza por consolidación (decimal). */
    maxConsolidationTaxRate: 0.35,
    /** Con informalidad superior a este umbral se evitan subidas de impuestos directos. */
    informalityTaxHikeThreshold: 0.45,
    /** Deuda/PIB por debajo de la cual cabe estímulo fiscal (decimal). */
    stimulusDebtThreshold: 0.45,
    /** Recorte por revisión del impuesto corporativo como estímulo (share). */
    stimulusCorporateTaxCutStep: 0.01,
    /** Piso del impuesto corporativo que la IA respeta al aplicar estímulo (decimal). */
    minStimulusCorporateTaxRate: 0.1,
    /** Desempleo (decimal) considerado alto para justificar estímulo. */
    highUnemploymentThreshold: 0.12,
    /** Índice de infraestructura por debajo del cual hay cuello de botella. */
    infrastructureBottleneckThreshold: 55,
    /** Aumento por revisión del gasto en infraestructura (share del PIB). */
    infrastructureBudgetStep: 0.002,
    /** Tope del gasto en infraestructura como share del PIB. */
    maxInfrastructureBudgetPctGdp: 0.1,
    /** Déficit anualizado (share del PIB) máximo para considerar el gasto controlado. */
    deficitControlledThreshold: 0.03,
    /** Déficit comercial anualizado (share del PIB) considerado crónico y elevado. */
    tradeDeficitToGdpThreshold: 0.02,
    /** Arancel (decimal) por debajo del cual se considera bajo. */
    lowTariffThreshold: 0.05,
    /** Arancel (decimal) por encima del cual se considera alto. */
    highTariffThreshold: 0.1,
    /** Inflación (decimal) desde la que se recortan aranceles altos. */
    highInflationTariffCutThreshold: 0.15,
    /** Subida por revisión del arancel medio (decimal). */
    tariffStep: 0.005,
    /** Recorte por revisión del arancel medio (decimal). */
    tariffCutStep: 0.01,
    /**
     * Parámetros de la IA discreta de Capa 1. Cada palanca usa umbrales de
     * subida y bajada separados (banda muerta) para evitar flip-flop.
     */
    discrete: {
      /** Carga tributaria: deuda/déficit alto sube; estímulo con cuentas sanas baja. */
      taxLevel: {
        /** Deuda/PIB desde la que se sube un nivel (decimal). */
        raiseDebtToGdp: 0.85,
        /** Déficit anualizado/PIB desde el que se sube un nivel (decimal). */
        raiseDeficitToGdp: 0.05,
        /** Deuda/PIB por debajo de la cual puede bajarse la carga (decimal). */
        lowerDebtToGdp: 0.55,
        /** Déficit anualizado/PIB por debajo del cual puede bajarse (decimal). */
        lowerDeficitToGdp: 0.02,
        /** Crecimiento mensual por debajo del cual hay recesión (decimal). */
        stimulusGdpGrowthThreshold: 0,
        /** Desempleo desde el que se justifica estímulo fiscal (decimal). */
        stimulusUnemploymentThreshold: 0.12,
        /** Niveles que puede saltar la IA en una emergencia aguda. */
        emergencyStepLevels: 2,
      },
      /** Postura monetaria: inflación alta endurece; deflación/desempleo relaja. */
      monetaryStance: {
        /** Inflación desde la que se sube la postura (decimal). */
        raiseInflationThreshold: 0.06,
        /** Inflación hasta la que se baja la postura con desempleo alto (decimal). */
        lowerInflationThreshold: 0.02,
        /** Inflación en deflación que habilita estímulo aunque el desempleo sea bajo. */
        deflationThreshold: 0,
        /** Desempleo bajo que, junto a inflación alta, justifica endurecer. */
        lowUnemploymentThreshold: 0.06,
        /** Desempleo alto que, junto a inflación baja, justifica relajar. */
        highUnemploymentThreshold: 0.12,
        /** Inflación de shock que justifica subir dos niveles. */
        shockInflationThreshold: 0.25,
        /** Inflación de emergencia que ignora cooldown y permite doble salto. */
        emergencyInflationThreshold: 0.2,
        /** Niveles que puede saltar la IA en una emergencia aguda. */
        emergencyStepLevels: 2,
      },
      /** Postura comercial: déficit crónico protege; superávit o inflación alta abren. */
      tradeStance: {
        /** Déficit comercial anualizado/PIB que justifica proteccionismo. */
        raiseDeficitToGdp: 0.03,
        /** Déficit comercial anualizado/PIB hasta el que se puede abrir más. */
        lowerDeficitToGdp: 0.01,
        /** Inflación máxima para subir aranceles (evita espiral de precios). */
        raiseMaxInflation: 0.1,
        /** Inflación alta desde la que se recortan aranceles para aliviar precios. */
        highInflationOpenThreshold: 0.15,
      },
      /** Bloques presupuestarios: necesidad 0-100 con banda muerta y resguardo fiscal. */
      budgetLevels: {
        fiscalStress: {
          /** Deuda/PIB que activa recorte presupuestario. */
          debtToGdp: 0.85,
          /** Déficit anualizado/PIB que activa recorte presupuestario. */
          deficitToGdp: 0.05,
        },
        fiscalHeadroom: {
          /** Deuda/PIB máxima para expandir bloques. */
          debtToGdp: 0.6,
          /** Déficit anualizado/PIB máximo para expandir bloques. */
          deficitToGdp: 0.03,
        },
        blocks: {
          infrastructure: { raiseNeedThreshold: 45, lowerNeedThreshold: 25 },
          welfare: { raiseNeedThreshold: 45, lowerNeedThreshold: 25 },
          educationScience: { raiseNeedThreshold: 45, lowerNeedThreshold: 25 },
          securityJustice: { raiseNeedThreshold: 45, lowerNeedThreshold: 25 },
          defense: { raiseNeedThreshold: 45, lowerNeedThreshold: 25 },
        },
      },
      /** Propuesta de megaproyectos: salud fiscal, capacidad y slots libres. */
      megaproject: {
        /** Saldo fiscal anualizado/PIB mínimo para iniciar obra (decimal). */
        minFiscalBalanceToGdp: -0.02,
        /** Deuda/PIB máxima para iniciar obra (decimal). */
        maxDebtToGdp: 0.75,
        /** Puntos por coincidencia completa con rasgos ideales del catálogo. */
        idealTraitBonus: 100,
        /** Puntos máximos por necesidades del país/región (0-100 normalizado). */
        needBonusScale: 40,
        /** Puntaje mínimo para proponer un megaproyecto. */
        minScore: 5,
      },
      /** Plan de Estabilización ante crisis social o de deuda prolongada. */
      stabilization: {
        /** Semanas consecutivas de crisis activa para activar el plan. */
        minActiveWeeks: 3,
        /** Nivel tributario máximo durante el plan (evita el nivel extremo). */
        maxTaxLevel: "high",
        /** Nivel tributario en crisis social sin crisis de deuda prolongada. */
        socialTaxLevel: "standard",
        /** Nivel tributario en crisis de deuda (consolidación prudente). */
        debtTaxLevel: "high",
        /** Prioridad de Seguridad y Bienestar bajo crisis social. */
        socialPriorityLevel: "national_priority",
        /** Nivel objetivo del resto de bloques en consolidación de deuda. */
        debtNonPriorityLevel: "maintenance",
        /** Deuda/PIB máxima para proponer el Centro de Control Territorial. */
        maxDebtToGdpForMegaproject: 3,
        /** Megaproyecto prioritario durante el plan de estabilización. */
        priorityMegaprojectId: "territorial_control_center",
        /** Rasgo regional donde se prioriza el megaproyecto de estabilización. */
        priorityRegionTrait: "conflict_zone",
        /** Recuperación semanal de aprobación mientras el plan está activo (índice 0-100). */
        approvalRecoveryPerWeek: 0.475,
        /** Recuperación semanal de estabilidad mientras el plan está activo (índice 0-100). */
        stabilityRecoveryPerWeek: 0.475,
        /** Contiene la Guerra Civil y revierte la deriva autocrática durante el plan. */
        civilWarContainment: true,
        /** Aprobación mínima para cerrar el plan una vez enfriadas las crisis. */
        exitApprovalThreshold: 50,
        /** Estabilidad mínima para cerrar el plan una vez enfriadas las crisis. */
        exitStabilityThreshold: 50,
        /** Deuda/PIB máxima para cerrar el plan. */
        exitMaxDebtToGdp: 1.2,
        /** Déficit/PIB máximo para cerrar el plan. */
        exitMaxDeficitToGdp: 0.05,
      },
    },
  },

  cabinet: {
    /** Semanas entre acciones ordinarias de un ministro delegado. */
    cadenceWeeks: 4,
    /** Cambio mínimo (en valor absoluto) para emitir una decisión. */
    changeEpsilon: 1e-6,
    /** Decimales a los que se redondean los ajustes para evitar ruido numérico. */
    roundingDecimals: 6,
    competence: {
      min: 0,
      max: 100,
      /** Factor mínimo de ajuste con competencia 0. */
      minFactor: 0.25,
      /** Incremento del factor al pasar de competencia mínima a máxima. */
      factorSpan: 0.75,
    },
    emergencies: {
      inflationThreshold: 0.15,
      deficitToGdpThreshold: 0.06,
      socialStabilityThreshold: 25,
      securityIndexThreshold: 40,
      internalConflictThreshold: 0.6,
      resourceShortageThreshold: 0.35,
    },
    monetary: {
      neutralRealRate: 0.005,
      inflationTarget: 0.03,
      neutralUnemploymentRate: 0.06,
      antiInflationInflationWeight: 1.5,
      antiInflationUnemploymentWeight: 0.15,
      balancedInflationWeight: 0.8,
      balancedUnemploymentWeight: 0.35,
      proGrowthInflationWeight: 0.3,
      proGrowthUnemploymentWeight: 1,
      antiInflationStep: 0.015,
      balancedStep: 0.01,
      proGrowthStep: 0.01,
    },
    finance: {
      targetDeficitShare: 0.03,
      austerityDebtTrigger: 0.7,
      austerityTaxStep: 0.006,
      balancedTaxStep: 0.004,
      balancedTaxCutStep: 0.003,
      balancedDebtCutThreshold: 0.45,
      growthStimulusGrowthThreshold: 0,
      growthStimulusUnemploymentThreshold: 0.1,
      growthStimulusStep: 0.008,
      minCorporateTaxRate: 0.1,
      minIncomeTaxRate: 0.02,
      informalityThreshold: 0.45,
      maxTaxRate: 0.55,
    },
    trade: {
      freeTradeTargetTariff: 0.02,
      industrialTargetTariff: 0.08,
      protectionTargetTariff: 0.15,
      freeTradeStep: 0.01,
      industrialStep: 0.006,
      protectionStep: 0.01,
      resourceTariffStep: 0.005,
      resourceSubsidyStep: 0.002,
      resourceSubsidyCutStep: 0.003,
      maxResourceTariff: 0.3,
      /** Techo de subsidio por recurso; evita espiral fiscal del gabinete a 480 semanas. */
      maxResourceSubsidy: 0.005,
      industrialResources: ["minerals", "materials", "machinery", "electronics"],
      strategicResources: ["food", "energy", "pharma", "armaments"],
    },
    social: {
      infrastructureTargetIndex: 60,
      socialStabilityTargetIndex: 55,
      infraWeights: { energy: 0.4, transport: 0.35, telecom: 0.25 },
      targetBudgetShares: {
        infrastructure: 0.03,
        education: 0.06,
        healthAndSocial: 0.09,
        researchAndDev: 0.015,
      },
      infrastructurePushStep: 0.003,
      researchPushStep: 0.001,
      educationStep: 0.002,
      healthStep: 0.003,
      balancedStep: 0.002,
      maxBudgetTotalShare: 0.85,
    },
    security: {
      securityTargetIndex: 65,
      conflictThreshold: 0.35,
      defenseStep: 0.003,
      adminJusticeStep: 0.002,
      deterrenceStep: 0.004,
      civicOrderStep: 0.003,
      /** Cap total de gasto público bajo mandato de seguridad; contiene defensa en países en crisis. */
      maxBudgetTotalShare: 0.3,
    },
    passives: {
      neutralIntegrity: 50,
      neutralCompetence: 50,
      neutralIdeology: 0,
      ideologyMin: -1,
      ideologyMax: 1,
    },
  },
  discretePolicies: {
    /** Semanas de enfriamiento tras cambiar una palanca discreta. */
    cooldownWeeks: 24,
    /** Carga tributaria total objetivo por nivel antes de repartir por estructura. */
    taxLevelScales: {
      minimal: 0.2,
      low: 0.36,
      standard: 0.52,
      high: 0.68,
      extreme: 0.84,
    },
    /** Mezcla (renta, sociedades, consumo) por ley de estructura tributaria. */
    taxStructureMixes: {
      tax_indirect_regressive: { income: 0.15, corporate: 0.3, consumption: 0.55 },
      tax_mixed_balanced: { income: 0.3, corporate: 0.4, consumption: 0.3 },
      tax_progressive_direct: { income: 0.5, corporate: 0.35, consumption: 0.15 },
      tax_pro_corporate_investment: { income: 0.3, corporate: 0.1, consumption: 0.6 },
    },
    /** Spread real objetivo sobre la inflación por postura monetaria. */
    monetaryRealSpreads: {
      aggressive_stimulus: -0.02,
      expansive: -0.005,
      neutral: 0.01,
      restrictive: 0.025,
      anti_inflation_shock: 0.05,
    },
    /** Leyes de institución monetaria que bloquean el control manual de la postura. */
    monetaryStanceLockLaws: ["monetary_independent_cb"],
    /** Umbrales discretos de la regla de Taylor aplicada por banca central independiente. */
    taylorRule: {
      shockInflation: 0.25,
      highInflation: 0.08,
      deflation: 0,
      crisisUnemployment: 0.2,
      highUnemployment: 0.12,
    },
    tradeStances: {
      free_trade: {
        tariff: 0.015,
        competitivenessDelta: 0.04,
        diplomaticFrictionDelta: -0.05,
      },
      selective_openness: {
        tariff: 0.05,
        competitivenessDelta: 0,
        diplomaticFrictionDelta: 0,
      },
      protectionism: {
        tariff: 0.14,
        competitivenessDelta: -0.05,
        diplomaticFrictionDelta: 0.08,
      },
      autarky: {
        tariff: 0.3,
        competitivenessDelta: -0.12,
        diplomaticFrictionDelta: 0.2,
      },
    },
    /** Participación en % del PIB por bloque presupuestario y nivel de esfuerzo. */
    budgetBlockShares: {
      infrastructure: {
        austerity: { infrastructure: 0.015 },
        maintenance: { infrastructure: 0.032 },
        expansion: { infrastructure: 0.055 },
        national_priority: { infrastructure: 0.08 },
      },
      welfare: {
        austerity: { healthAndSocial: 0.075 },
        maintenance: { healthAndSocial: 0.135 },
        expansion: { healthAndSocial: 0.205 },
        national_priority: { healthAndSocial: 0.28 },
      },
      educationScience: {
        austerity: { education: 0.018, researchAndDev: 0.006 },
        maintenance: { education: 0.036, researchAndDev: 0.012 },
        expansion: { education: 0.06, researchAndDev: 0.02 },
        national_priority: { education: 0.086, researchAndDev: 0.029 },
      },
      securityJustice: {
        austerity: { adminAndJustice: 0.032 },
        maintenance: { adminAndJustice: 0.052 },
        expansion: { adminAndJustice: 0.072 },
        national_priority: { adminAndJustice: 0.095 },
      },
      defense: {
        austerity: { defense: 0.012 },
        maintenance: { defense: 0.024 },
        expansion: { defense: 0.04 },
        national_priority: { defense: 0.06 },
      },
    },
    /** Capacidad máxima de megaproyectos simultáneos según el nivel de infraestructura. */
    megaprojectCapacityByInfraLevel: {
      austerity: 0,
      maintenance: 1,
      expansion: 2,
      national_priority: 3,
    },
    /** Reacción de afinidad partidaria: eje económico [-1 izquierda, +1 derecha]. */
    partyAffinityReaction: {
      ideologicalSensitivity: 6,
      constraintViolationPenalty: 12,
      levers: {
        taxLevel: { minimal: 1, low: 0.5, standard: 0, high: -0.5, extreme: -1 },
        monetaryStance: {
          aggressive_stimulus: -1,
          expansive: -0.5,
          neutral: 0,
          restrictive: 0.5,
          anti_inflation_shock: 1,
        },
        tradeStance: { free_trade: 1, selective_openness: 0.33, protectionism: -0.33, autarky: -1 },
        budgetLevels: { austerity: 1, maintenance: 0, expansion: -0.5, national_priority: -1 },
      },
    },
    /** Impacto inmediato en aprobación del gobierno por cambio de palanca. */
    approvalImpact: {
      constraintViolationPenalty: 2,
      levers: {
        taxLevel: { minimal: 1.5, low: 0.75, standard: 0, high: -1, extreme: -2.5 },
        monetaryStance: {
          aggressive_stimulus: 0.25,
          expansive: 0.15,
          neutral: 0,
          restrictive: -0.1,
          anti_inflation_shock: -0.4,
        },
        tradeStance: { free_trade: 0.5, selective_openness: 0, protectionism: -0.3, autarky: -1 },
        budgetLevels: { austerity: -1.5, maintenance: 0, expansion: 1, national_priority: 1.5 },
      },
    },
  },

  megaprojects: {
    /** Capacidad simultánea de obras activas (1-3) según PIB y bloque Infraestructura. */
    minCapacity: 1,
    maxCapacity: 3,
    /** PIB (miles de millones USD) que suma 1 a la capacidad base. */
    gdpTier2Billions: 150,
    /** PIB (miles de millones USD) que suma 2 a la capacidad base. */
    gdpTier3Billions: 500,
    /** Aporte de cada nivel del bloque Infraestructura y Energía a la capacidad. */
    infrastructureContribution: {
      austerity: 0,
      maintenance: 0,
      expansion: 1,
      national_priority: 2,
    },
    /** Bono por rasgo regional ideal: +25% velocidad y +25% efecto. */
    idealTraitSpeedBonus: 0.25,
    idealTraitEffectBonus: 0.25,
    /** Fronteras de fase en porcentaje de progreso. */
    phase1EndPct: 25,
    phase2EndPct: 85,
    completionPct: 100,
    /** Porcentaje del costo total pagado al iniciar la obra. */
    upfrontPct: 0.2,
    /** Incremento del multiplicador de sobrecosto al dispararse una señal. */
    overrunMultiplierIncrement: 0.1,
    /** Tope superior del multiplicador de sobrecosto. */
    overrunMaxMultiplier: 2,
    /** Competencia neutral (1-5) y bono de velocidad semanal por punto del Ministro de Infraestructura. */
    ministerNeutralCompetence: 3,
    ministerSpeedBonusPerPoint: 0.05,
    /** Señales semanales de Fase 2 evaluadas vía rng inyectado. */
    overrunBaseWeeklyProb: 0.01,
    corruptionBaseWeeklyProb: 0.008,
    /** Peso adicional por cada punto de integridad por debajo de 5 (0..1 por punto). */
    corruptionIntegrityWeightPerPoint: 0.5,
    /** Multiplicador de probabilidad si el ministro tiene rasgo hidden_corrupt. */
    corruptionHiddenCorruptMultiplier: 2,
    sabotageBaseWeeklyProb: 0.012,
    /** Umbral estricto de orden regional bajo el cual puede haber sabotaje. */
    sabotageOrderThreshold: 45,
    /** Reembolso del costo inicial al cancelar solo durante Fase 1 (licencias). */
    cancellationRefundPct: 0.25,
    /** Penalización menor de aprobación al cancelar una obra. */
    cancellationApprovalPenalty: 2,
  },

  technology: {
    /** Opciones ofrecidas por rama libre (mazo emergente ponderado). */
    choicesPerBranch: 3,
    /** Hitos de Era I completados necesarios para ascender a Era II. */
    milestonesRequiredForEra2: 3,
    /** Puntos semanales base por rama, escalados por el tamaño económico del país. */
    baseSciencePointsPerWeek: 0.09,
    referenceGdpBillionsUsd: 100,
    minEconomyScale: 0.6,
    maxEconomyScale: 1.6,
    maxSciencePointsPerWeek: 100,
    /** Multiplicador del bloque Educación y Ciencia según nivel de esfuerzo. */
    educationScienceBudgetMultipliers: {
      austerity: 0.65,
      maintenance: 1,
      expansion: 1.3,
      national_priority: 1.6,
    },
    /** Polos Universitarios (`tech_university_hub`) completados en regiones. */
    universityHubBonusPerPolo: 0.08,
    maxUniversityHubBonus: 0.24,
    /** Megaproyectos Únicos científicos completados (por efectos/tecnología). */
    uniqueMegaprojectBonus: 0.05,
    maxUniqueMegaprojectBonus: 0.2,
    scienceMegaprojectMinTelecomEffect: 6,
    scienceMegaprojectMinGrowthAnnual: 0.003,
    /** Bono de régimen democrático frente a la penalización autocrática. */
    regimeScienceMultipliers: {
      democracy: 1.1,
      hybrid: 1.03,
      autocracy: 0.9,
    },
    /** Competencia media del gabinete (carteras presentes). */
    cabinetCompetence: {
      neutralV2: 3,
      perPointV2: 0.04,
      neutralLegacy: 50,
      perPointLegacy: 0.002,
      minFactor: 0.85,
      maxFactor: 1.15,
    },
    passiveScienceMultiplierMin: 0.5,
    passiveScienceMultiplierMax: 2.5,
    /** Fracción del bono pasivo de crecimiento anual que se realiza cada semana. */
    passiveGdpGrowthRealization: 0.1,
    /** Tope de la fracción de coste que puede aportar el Espionaje Tecnológico. */
    espionageBonusMaxFraction: 1,
    /** Regla determinista de elección automática para países IA. */
    ai: {
      drawWeightFactor: 1,
      milestoneBonus: 5,
      currentEraBonus: 2,
      unlockBonus: 1.5,
    },
  },

  strategicResources: {
    /** Producción semanal base por mil millones de PIB (unidades del catálogo). */
    productionUnitsPerGdp: 0.25,
    /** Demanda semanal base por mil millones de PIB (unidades del catálogo). */
    demandUnitsPerGdp: 0.23,
    /** Fracción de la producción nacional disponible para exportar por acuerdos. */
    exportableSupplyShare: 0.6,
    /** Peso semanal de las necesidades de Obras Únicas en construcción sobre la demanda. */
    uniqueMegaprojectNeedWeeklyWeight: 1,
    /** Tope del multiplicador de bonos de producción (rasgos + obras + tecnología). */
    maxProductionBonusMultiplier: 3,
    /** Sobrecoste del mercado automático mundial sobre el precio de referencia. */
    autoMarketSurchargePct: 0.25,
    /** Presión anual de inflación por unidad de déficit ponderado. */
    inflationAnnualScale: 0.08,
    /** Techo de la presión anual de inflación por recursos estratégicos (decimal). */
    maxInflationPressureAnnual: 0.5,
    /** Fracción de la presión anual de recursos que se transmite a la inflación observada. */
    inflationRealizationFactor: 0.05,
    /** Penalización de costo industrial por unidad de déficit ponderado. */
    industrialCostPenaltyScale: 0.35,
    /** Multiplicador mínimo de velocidad de obras por escasez de recursos. */
    minMegaprojectSpeedMultiplier: 0.5,
    /** Bono semanal de afinidad diplomática por acuerdo activo cumplido (puntos 0-100). */
    diplomaticAffinityBonusPerAgreementWeekly: 0.5,
    /** Sensibilidad del precio global a la fracción de déficit mundial no cubierta. */
    globalPriceScarcitySensitivity: 0.5,
    /** Techo del multiplicador del precio global por escasez. */
    maxGlobalPriceMultiplier: 2,
    /** Umbral para clasificar una condición como superávit/déficit. */
    conditionEpsilon: 1e-6,
    /** Decimales de redondeo de balanzas e impactos. */
    roundingDecimals: 6,
    /** Conversión de USD a miles de millones USD para flujos comerciales. */
    usdPerBillion: 1000000000,
  },

  politicsV2: {
    /** Intervalo electoral por defecto en semanas (4 años = 192). */
    defaultElectionIntervalWeeks: 192,
    /** Cotas de `seatShare` por partido tras normalizar. */
    minSeatShare: 0.02,
    maxSeatShare: 0.85,
    /** Mayoría estricta para gobernar en solitario. */
    majorityThreshold: 0.5,
    election: {
      approvalWeight: 0.45,
      growthWeight: 0.35,
      growthSpan: 0.05,
      inflationWeight: 0.3,
      inflationNeutral: 0.03,
      inflationSpan: 0.05,
      unemploymentWeight: 0.3,
      unemploymentNeutral: 0.08,
      unemploymentSpan: 0.06,
      securityWeight: 0.2,
      securityNeutral: 60,
      securitySpan: 20,
      promiseFulfilledBonus: 0.25,
      promiseBrokenPenalty: 0.35,
      /** Promesa que sigue activa sin cumplirse al llegar a las elecciones. */
      promiseUnfulfilledPenalty: 0.2,
      scandalPenaltyPerScandal: 0.25,
      governmentSensitivity: 0.55,
      oppositionSensitivity: 0.45,
      affinityWeight: 0.15,
      minMultiplier: 0.25,
      maxMultiplier: 2.5,
      performanceMin: -2,
      performanceMax: 2,
    },
    ideology: {
      /** Eje económico a partir del cual el gobierno es socialdemócrata o liberal. */
      economicExtremeThreshold: 0.25,
      /** Eje institucional a partir del cual el gobierno es garantista o autoritario. */
      institutionalThreshold: 0.3,
      /** Coeficientes anuales: se aplican semanalmente divididos por `ticksPerYear` (48). */
      violationApprovalPenaltyAnnual: 24,
      violationStabilityPenaltyAnnual: 12,
      violationAffinityPenaltyAnnual: 36,
      alignmentApprovalBonusAnnual: 12,
      alignmentStabilityBonusAnnual: 6,
      alignmentAffinityBonusAnnual: 18,
    },
    promises: {
      /** Número de promesas de mandato generadas por gobierno. */
      count: 3,
      fulfilledApprovalBonus: 2.5,
      fulfilledStabilityBonus: 1.5,
      fulfilledAffinityBonus: 4,
      brokenApprovalPenalty: 3.5,
      brokenStabilityPenalty: 2.5,
      brokenAffinityPenalty: 6,
      midtermApprovalPenalty: 1.2,
      midtermStabilityPenalty: 0.8,
      midtermAffinityPenalty: 2,
      targets: {
        unemploymentReduction: 0.01,
        inflationReduction: 0.01,
        gdpPerCapitaGrowthFactor: 1.05,
        stabilityIncrease: 2,
        debtReduction: 0.02,
        securityIncrease: 2,
      },
    },
  },

  regimeAndCivilWar: {
    drift: {
      min: 0,
      max: 100,
      /** Deriva semanal por punto de `autocraticDriftDelta` de las leyes vigentes. */
      lawWeeklyScale: 0.02,
      /** Caída inmediata de la deriva al ejecutar retroceso institucional. */
      rollbackDelta: 25,
    },
    thresholds: {
      /** Deriva mínima para habilitar la consolidación explícita de régimen. */
      consolidateAutocracy: 80,
      /** Deriva sostenida que consolida automáticamente un escalón. */
      autoConsolidateAutocracy: 90,
      /** Deriva por debajo de la cual se desescala el régimen si venía de arriba. */
      restoreDemocracy: 30,
      /** Deriva alta que activa el riesgo de Guerra Civil durante la transición. */
      civilWarTriggerDrift: 55,
      /** Estabilidad estrictamente inferior a este umbral dispara Guerra Civil. */
      civilWarStability: 30,
      /** Polarización crítica de partidos. */
      civilWarPolarization: 70,
      /** Estabilidad por debajo de la cual la polarización crítica es letal. */
      civilWarPolarizationStability: 45,
      /** Estabilidad mínima para contener la Guerra Civil. */
      containmentStability: 45,
      /** Seguridad mínima para contener la Guerra Civil. */
      containmentSecurity: 60,
    },
    polarization: {
      /** Distancia ideológica máxima en el plano [-1,1]² (`sqrt(2)`). */
      maxIdeologyDistance: 1.4142135623730951,
      dispersionWeight: 0.5,
      alienationWeight: 0.5,
    },
    civilWar: {
      /** Cuenta regresiva visible antes de la derrota por `anarchy_civil_war`. */
      initialCountdownWeeks: 16,
      stabilityWeeklyDelta: 3,
      investmentClimateWeeklyDelta: 2.5,
      securityWeeklyDelta: 2.5,
      /** Contracción anualizada del PIB mientras hay Guerra Civil. */
      gdpGrowthAnnual: -0.12,
      /** Cota inferior del crecimiento semanal por Guerra Civil. */
      minWeeklyGrowthDelta: -0.2,
    },
    externalFriction: {
      highDriftThreshold: 55,
      highDriftSurcharge: 0.1,
    },
    /** Trade-off calibrado entre regímenes. */
    regimeModifiers: {
      democracy: {
        privateDevMultiplier: 1.08,
        corruptionDelta: -3,
        legislativeSpeedMultiplier: 1,
        reformSpeedMultiplier: 1,
        externalFrictionPenalty: 0,
        authoritarianLawFriction: 0.05,
      },
      hybrid: {
        privateDevMultiplier: 0.96,
        corruptionDelta: 1,
        legislativeSpeedMultiplier: 1.05,
        reformSpeedMultiplier: 1.15,
        externalFrictionPenalty: 0.02,
        authoritarianLawFriction: 0.12,
      },
      autocracy: {
        privateDevMultiplier: 0.88,
        corruptionDelta: 5,
        legislativeSpeedMultiplier: 1.25,
        reformSpeedMultiplier: 1.4,
        externalFrictionPenalty: 0.05,
        authoritarianLawFriction: 0.2,
      },
    },
  },

  reforms: {
    /** Duración de fase de estudio en democracia/híbrido (clamp 4-8 sem). */
    democracyStudyMinWeeks: 4,
    democracyStudyMaxWeeks: 8,
    /** Duración de fase de debate en democracia/híbrido (clamp 8-16 sem). */
    democracyDebateMinWeeks: 8,
    democracyDebateMaxWeeks: 16,
    /** Factor de velocidad de fases en autocracia (0.6 = 40% más rápida). */
    autocraticSpeedMultiplier: 0.6,
    /** Suelo de duración por fase en autocracia (semanas). */
    autocraticMinPhaseWeeks: 1,
    /** Semanas de la fase de votación final. */
    votePhaseWeeks: 1,
    /** Cohesión ponderada mínima de facciones para aprobar en autocracia. */
    autocraticCohesionThreshold: 0.45,
    /** Desgaste de estabilidad al promulgar por decreto/cohesión en autocracia. */
    autocraticDecreeStabilityPenalty: 6,
    /** Desgaste de aprobación al promulgar por decreto/cohesión en autocracia. */
    autocraticDecreeApprovalPenalty: 3,

    /** Pesos de proyección de voto por partido (escala 0-100). */
    basePartySupportPct: 50,
    ideologyWeightPct: 40,
    ideologyEconomicWeight: 0.6,
    ideologyInstitutionalWeight: 0.4,
    affinityNeutral: 50,
    affinityWeightPct: 20,
    coalitionBonusPct: 8,
    approvalNeutral: 50,
    approvalWeightPerPointPct: 0.2,
    supportBonusWeightPct: 100,
    cabinetAlignmentWeightPct: 8,
    /** Umbrales de aprobación en democracia/híbrido. */
    majorityThresholdShare: 0.5,
    supermajorityThresholdShare: 0.6,
    minSupportPct: 0,
    maxSupportPct: 100,

    /** Concesión política durante el debate. */
    concessionVoteBonus: 0.05,
    concessionDurationWeeks: 24,
    concessionAffinityBonus: 6,

    /** Soborno / fondos reservados durante el debate. */
    bribeSupportBonus: 0.12,
    maxBribesPerReform: 3,
    bribeCostGdpShare: 0.002,
    bribeMinCostBillionsUsd: 0.05,
    bribeScandalRiskIncrement: 0.18,
    /** Integridad de gabinete neutra (0-100) y multiplicadores de riesgo. */
    bribeCabinetIntegrityNeutral: 50,
    bribeLowIntegrityRiskMultiplier: 1,
    bribeHighIntegrityRiskReduction: 0.5,
    bribeMinIntegrityRiskMultiplier: 0.25,
    /** Reducción máxima del riesgo si existe Plataforma de Estado Digital. */
    digitalStatePlatformScandalRiskReduction: 0.5,

    /** Escándalo semanal durante el debate. */
    scandalWeeklyProbabilityScale: 0.35,
    scandalApprovalPenalty: 12,
    scandalStabilityPenalty: 8,
    scandalPartyAffinityPenalty: 10,
    scandalRiskAfterEruption: 0,

    /** Penalizaciones de aprobación por rechazo o retirada. */
    rejectionApprovalPenalty: 3,
    withdrawApprovalPenalty: 1,
  },

  cabinetV2: {
    /** Año de inicio del horizonte 2000–2200 usado para fechar memorandos desde `tick`. */
    startYear: 2000,
    /** Semanas entre acciones ordinarias de un ministro delegado (1 trimestre). */
    cadenceWeeks: 12,
    roundingDecimals: 6,
    changeEpsilon: 1e-6,
    competence: {
      min: 1,
      max: 5,
      neutral: 3,
    },
    defaultMandates: {
      finance: "balanced_growth",
      infrastructure: "megaproject_push",
      interior: "rule_of_law",
      foreignTrade: "selective_balance",
    },
    dismissal: {
      partyAffinityPenalty: 4,
      approvalPenalty: 2,
      seatShareScale: 2,
      seatShareMinMultiplier: 0.5,
      seatShareMaxMultiplier: 1.5,
    },
    bonuses: {
      finance: {
        taxEfficiency: {
          perCompetencePoint: 0.02,
          perIntegrityPoint: 0.01,
          traitBonuses: {
            technocrat: 0.02,
            populist: -0.015,
            hawk: 0,
            reformer: 0.01,
            hidden_corrupt: -0.03,
            visionary: 0.01,
          },
          min: -0.15,
          max: 0.15,
        },
        investmentClimate: {
          perCompetencePoint: 0.5,
          perIntegrityPoint: 0.25,
          perEconomicIdeology: 1.5,
          traitBonuses: {
            technocrat: 0.75,
            populist: -0.75,
            hawk: -0.25,
            reformer: 0.5,
            hidden_corrupt: -1.25,
            visionary: 1,
          },
          min: -4,
          max: 4,
        },
      },
      infrastructure: {
        speedMultiplier: {
          neutral: 1,
          perCompetencePoint: 0.03,
          perIntegrityPoint: 0.01,
          traitBonuses: {
            technocrat: 0.03,
            populist: -0.02,
            hawk: 0,
            reformer: 0,
            hidden_corrupt: -0.03,
            visionary: 0.05,
          },
          min: 0.9,
          max: 1.15,
        },
      },
      interior: {
        regionalOrder: {
          perCompetencePoint: 1.5,
          perIntegrityPoint: 0.5,
          perInstitutionalIdeology: 1,
          traitBonuses: {
            technocrat: 0.5,
            populist: -1,
            hawk: 3,
            reformer: 1,
            hidden_corrupt: -2,
            visionary: 0,
          },
          min: -10,
          max: 10,
        },
        security: {
          perCompetencePoint: 1,
          perIntegrityPoint: 0.5,
          perInstitutionalIdeology: 0.5,
          traitBonuses: {
            technocrat: 0.5,
            populist: -0.5,
            hawk: 4,
            reformer: 0,
            hidden_corrupt: -2,
            visionary: 0.25,
          },
          min: -8,
          max: 8,
        },
      },
      foreignTrade: {
        exportCompetitiveness: {
          perCompetencePoint: 0.01,
          perIntegrityPoint: 0.005,
          perEconomicIdeology: 0.01,
          traitBonuses: {
            technocrat: 0.01,
            populist: -0.005,
            hawk: 0,
            reformer: 0.005,
            hidden_corrupt: -0.01,
            visionary: 0.01,
          },
          min: -0.08,
          max: 0.08,
        },
      },
    },
    reform: {
      ideologyEconomicWeight: 0.6,
      ideologyInstitutionalWeight: 0.4,
      perMinisterSupportPct: 1.25,
      reformerBonusPct: 0.5,
      populistPenaltyPct: 0.25,
      minSupportPct: -8,
      maxSupportPct: 8,
    },
    scandal: {
      /** Riesgo semanal de escándalo por nivel de integridad (índices 1..5). */
      integrityWeeklyRiskByIntegrity: [0, 0.06, 0.03, 0.005, 0, 0],
      hiddenCorruptWeeklyRisk: 0.04,
      digitalPlatformMitigationMultiplier: 0.5,
      approvalPenalty: 3,
      stabilityPenalty: 2,
      partyAffinityPenalty: 6,
    },
    delegation: {
      finance: {
        targetDeficitShare: 0.03,
        balancedRaiseDeficitShare: 0.04,
        healthyDeficitShare: 0.02,
        highDebtToGdp: 0.7,
        healthyDebtToGdp: 0.45,
        proInvestmentMaxDebtToGdp: 0.75,
        proInvestmentMaxDeficitShare: 0.05,
        inflationHigh: 0.06,
        inflationLow: 0.02,
        unemploymentHigh: 0.12,
      },
      infrastructure: {
        infraTargetIndex: 60,
        infraWeights: { energy: 0.4, transport: 0.35, telecom: 0.25 },
        stabilityThreshold: 45,
      },
      interior: {
        securityTargetIndex: 65,
        conflictThreshold: 0.35,
        stabilityThreshold: 50,
      },
      foreignTrade: {
        tradeDeficitShare: 0.02,
        tradeSurplusShare: 0.02,
      },
      emergencies: {
        deficitToGdpThreshold: 0.06,
        inflationThreshold: 0.15,
        socialStabilityThreshold: 25,
        securityIndexThreshold: 40,
        internalConflictThreshold: 0.6,
        infrastructureIndexThreshold: 35,
        tradeDeficitToGdpThreshold: 0.06,
      },
    },
  },

  diplomacy: {
    initialScore: 0,
    neutralTrust: 50,
    initialTradeWeight: 10,
    initialTradeTrustWeight: 8,
    initialRegimeWeight: 8,
    initialRegimeTrustWeight: 8,
    regimeCompatibility: {
      democracy: { democracy: 1, hybrid: 0, autocracy: -1 },
      hybrid: { democracy: 0, hybrid: 1, autocracy: 0 },
      autocracy: { democracy: -1, hybrid: 0, autocracy: 1 },
    },
    weekly: {
      missionScorePerWeek: 0.75,
      missionTrustPerWeek: 0.5,
      scoreDriftPerWeek: 0.08,
      trustDriftPerWeek: 0.05,
      agreementAffinityScoreWeight: 1,
      rivalScoreThreshold: -40,
      rivalRecoverScoreThreshold: -20,
      allianceBreakScoreThreshold: 5,
      embargoTradeFrictionDelta: 0.35,
      vassalTributeAnnualGdpShare: 0.01,
      vassalTributeMaxRevenueShare: 0.25,
    },
    evaluation: {
      relationWeight: 0.3,
      trustWeight: 0.25,
      regimeWeight: 6,
      resourceBalanceWeight: 12,
      pricePremiumWeight: 30,
      embargoPenalty: 25,
      vassalStrengthWeight: 20,
      vassalGdpRatioCap: 1,
      vassalStabilityWeight: 0.3,
      vassalSecurityWeight: 0.3,
      vassalGdpWeight: 0.4,
    },
    thresholds: {
      resourceAgreement: 5,
      economicAlliance: 20,
      defensePact: 30,
      independence: 25,
    },
    actions: {
      embargoScorePenalty: 35,
      embargoTrustPenalty: 25,
      liftEmbargoScoreBonus: 5,
      liftEmbargoTrustBonus: 5,
      allianceScoreBonus: 10,
      allianceTrustBonus: 8,
      independenceScoreBonus: 15,
      independenceTrustBonus: 10,
      cyberScorePenalty: 30,
      cyberTrustPenalty: 25,
      cyberEmbargoScoreThreshold: -45,
    },
    ai: {
      reviewIntervalWeeks: 12,
      maxActionsPerReview: 4,
      resourceAgreementDurationWeeks: 52,
      resourceAgreementPricePremium: 0.15,
      maxVolumeShareOfDeficit: 1,
      maxVolumeShareOfSurplus: 0.5,
      lowTrustThreshold: 30,
      lowTrustScoreThreshold: -20,
      embargoResponseScoreThreshold: -15,
      allianceProposalMinScore: 45,
      allianceProposalMinTrust: 65,
    },
    conditionEpsilon: 1e-6,
    roundingDecimals: 6,
  },

  cyber: {
    baseCapacity: 10,
    telecomCapacityWeight: 0.35,
    capacityPerCyberTech: 3,
    digitalStateLawIds: [
      "security_integral",
      "security_rights_based",
      "market_mixed_economy",
      "market_free_enterprise",
      "market_state_capitalism",
    ],
    digitalStateLawBonus: 3,
    digitalStateProjectId: "digital_state_platform",
    digitalStateProjectBonus: 7,
    digitalStateProjectCap: 2,
    securityBudgetCapacityBonus: 6,
    defenseBudgetCapacityBonus: 5,
    baseDefense: 8,
    securityBudgetDefenseBonus: 4,
    defenseBudgetDefenseBonus: 8,
    budgetLevelFactor: {
      austerity: 0.2,
      maintenance: 0.5,
      expansion: 0.8,
      national_priority: 1,
    },
    postureDefenseMultiplier: {
      minimal: 0.6,
      standard: 1,
      hardened: 1.4,
    },
    maxActiveOperationsBase: 1,
    maxActiveOperationsCap: 2,
    secondOperationCapacityThreshold: 55,
    recentCompletedOperationsLimit: 20,
    progress: {
      basePerWeek: 5,
      attackerCapacityWeight: 0.09,
      defenderDefenseWeight: 0.05,
      minPerWeek: 1.5,
      maxPerWeek: 12,
    },
    block: {
      advantageThreshold: 15,
      baseChance: 0.05,
      perAdvantagePoint: 0.015,
      maxChance: 0.85,
    },
    attribution: {
      baseProbability: 0.05,
      defenderDefenseWeight: 0.004,
      attackerCapacityWeight: 0.003,
      opTypeRiskBonus: {
        tech_espionage: 0,
        infra_sabotage: 0.08,
        political_destabilization: 0.12,
      },
      minProbability: 0.01,
      maxProbability: 0.9,
      lowThreshold: 0.12,
      moderateThreshold: 0.28,
      highThreshold: 0.5,
    },
    effects: {
      techEspionageResearchCostFraction: 0.35,
      espionageBonusMaxFraction: 1,
      sabotageMegaprojectDelayWeeks: 4,
      sabotageMegaprojectProgressPenaltyPct: 12,
      sabotageRegionOrderDelta: -8,
      politicalStabilityDelta: -4,
      politicalApprovalDelta: -5,
      politicalProtestRiskDelta: 12,
    },
  },
} as const;

export type EngineConfig = typeof ENGINE_CONFIG;
