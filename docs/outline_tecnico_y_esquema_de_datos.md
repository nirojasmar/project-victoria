# Outline Técnico y Esquema de Datos (v0.2 – v1.0)

Este documento define la arquitectura técnica, el stack vigente, el modelo de datos y la evolución del motor de simulación de *Project Victoria* desde el MVP v0.1 completado hasta la v1.0, incorporando la migración a **ticks semanales (48 ticks/año)** y los sistemas del roadmap actualizado.

---

## 1. Stack Tecnológico Vigente

| Capa | Tecnología | Propósito |
| :--- | :--- | :--- |
| **Motor (*Headless*)** | TypeScript + Node.js (`ES2022` puro) | Simulación matemática pura, sin DOM ni `fs` en `core/` o `systems/`. |
| **Validación de Datos** | Zod v4 | Validación estricta de perfiles JSON, eventos, guardados y futuras definiciones de recursos/reformas. |
| **Testing e Invariantes** | Vitest + Testing Library (`jsdom`) | Pruebas unitarias, invariantes multi-año, contagio causal, CLI y flujo web. |
| **Determinismo** | `seedrandom` con `{ state: true }` | PRNG reproducible y serializable (`getState` / `restoreRng`) para Guardar/Cargar exacto. |
| **Interfaz (UI)** | React + Vite + Tailwind CSS | Dashboard interactivo de alta densidad de datos. |
| **Ejecución Asíncrona** | Web Worker (`simulation.worker.ts`) | Aísla `stepWorld()` del hilo principal del navegador. |
| **Estado de UI** | Zustand | Estado global ligero, borradores de política (*staged policies*) y reloj de simulación. |
| **Tablas y Gráficas** | TanStack Table + ECharts | Rankings ordenables, matrices bilaterales y series históricas comparables. |
| **Mapas / 3D (Fase 5–6)** | MapLibre GL / D3-geo + Three.js | Mapa geopolítico interactivo y visor modular de armamento. |

---

## 2. Arquitectura del Monorepo

```text
project-victoria/
├── package.json
├── pnpm-workspace.yaml
├── docs/                     # Visión, roadmap, outline, calibración y progreso
├── packages/
│   ├── engine/               # Núcleo puro TS (lib: ["ES2022"], cero DOM, cero fs)
│   │   ├── src/
│   │   │   ├── config/       # ENGINE_CONFIG (constantes calibrables y presets de dificultad)
│   │   │   ├── schema/       # CountryProfile, WorldState, WorldEvents, Journal, Resources
│   │   │   ├── systems/      # Módulos puros: economy, fiscal, infra, trade, politics, security, ai, events...
│   │   │   ├── core/         # step(), stepWorld(), rng, tracked, history, runner
│   │   │   └── index.ts
│   │   └── tests/            # Invariantes, estrés, contagio y calibración
│   └── data/                 # 100% data-driven: manifiesto estático para Web y CLI
│       ├── src/index.ts      # Exporta RAW_COUNTRY_PROFILES, RAW_EVENTS, etc.
│       ├── countries/        # 12 países jugables + RDM.json
│       └── events/           # Catálogos de eventos históricos (2022–2026) y dinámicos
└── apps/
    ├── cli/                  # Runner de consola (1 país y --world, export CSV/JSON)
    └── web/                  # Dashboard jugable (React + Vite + Web Worker + Zustand + ECharts)
```

---

## 3. Principios Invariables del Motor

1. **Función pura e inmutable:** `stepWorld(world, playerDecisions, rng, options)` nunca muta `world` ni sus subestructuras; devuelve `{ state, report }`.
2. **Determinismo bit a bit:** Prohibido `Math.random()` o `Date.now()` en el motor. Toda iteración sobre países sigue `world.countryOrder`.
3. **100% *Data-Driven*:** Prohibido `if (country.id === "COL")` o `if (country.id === "USA")`. Propiedades especiales (`playable`, `isReserveCurrency`, `structuralModifiers`, `journalEntries`, `securityIndex`) se leen desde JSON.
4. **Trazabilidad integrada (`TrackedMetric`):** Cada métrica relevante devuelve `{ value, previous, drivers[] }` donde $\sum \text{driver.delta} = \text{value} - \text{previous}$. La UI nunca duplica fórmulas económicas.
5. **Conservación contable del comercio:** En cada tick, $X_i = \sum_{j \ne i} F_{ij}$ y $M_j = \sum_{i \ne j} F_{ij}$, garantizando $\left|\sum_i X_i - \sum_i M_i\right| < 10^{-6}$.

---

## 4. Convención de Unidades y Migración a Ticks Semanales (Fase 3.5)

### 4.1. Unidades Estándar

| Magnitud | Unidad | Ejemplo |
| :--- | :--- | :--- |
| **Dinero (PIB, deuda, reservas, flujos)** | Miles de millones USD constantes (`billions`) | `318.52` = USD \$318.52B |
| **Población** | Millones de habitantes | `51.2` = 51.2M |
| **Tasas y proporciones** | Decimales (`0.0` a `1.0+`) | `0.035` = 3.5% |
| **Índices (infraestructura, seguridad, aprobación, estabilidad, clima)** | Normalizados `[0, 100]` | `68.5` |
| **Tasas en JSON** | Siempre **anualizadas** | Inflación `0.069` anual |

### 4.2. Modelo Temporal Semanal (`48 ticks/año`)
A partir de la **Fase 3.5**, el motor adopta un calendario regular de **4 semanas por mes (48 ticks por año)** para combinar precisión de ritmo con aritmética limpia de meses y trimestres:

* `ticksPerMonth = 4`, `monthsPerYear = 12`, `ticksPerYear = 48`.
* Cada estado almacena `{ tick, year, month, week }` con `week` $\in \{1, 2, 3, 4\}$ (formato de fecha `2022-01 S1`).
* **Conversión de tasas anuales a semanales:**
  $$r_{\text{semanal}} = (1 + r_{\text{anual}})^{1/48} - 1$$
* **Flujos fiscales y comerciales por tick:** Los flujos anualizados se dividen entre `48` (en lugar de `12`).
* **Suavizados e inercia:** Las constantes de inercia mensual $\lambda_m$ se reescalan a semanal mediante $\lambda_w = \lambda_m^{1/4}$ para preservar la misma dinámica anual sin acelerar ni frenar artificialmente las tendencias.
* **Cadencia diferenciada:**
  * *Cada semana:* Eventos dinámicos, decisiones del *Buzón*, actualización de indicadores, alertas de crisis y avances del *Journal*.
  * *Cada 4 semanas (cierre de mes):* Registro en `HistorySeries` (o semanal opcional), reportes ejecutivos de ministros y revisión de metas.
  * *Cada 12 semanas (trimestre):* Revisión estándar de la IA económica (salvo emergencia).

---

## 5. Esquema de Datos de Países (Evolución v0.1 → v1.0)

Los 13 perfiles reales viven en `packages/data/countries/*.json` y se validan con `CountryProfileSchema`.

### 5.1. Bloques Vigentes (v0.1 — Implementados)
* `id`, `iso2`, `name`, `region`, `playable`, `baselineYear`, `startDate`.
* `demographics`: `populationMillions`, `populationGrowthRate`.
* `economy`: `gdpBillionsUsd`, `gdpPerCapitaPppUsd`, `sectors` (`agriculture`, `oilAndMining`, `industry`, `services`, `technology` sumando `1.0`), `inflationRate`, `unemploymentRate`, `informalityRate`, `centralBankRate`, `exchangeRateIndex`.
* `fiscal`: `debtBillionsUsd`, `debtToGdpRatio`, `bondYield10y`, `reservesBillionsUsd`, `creditRating`, `creditRatingScore` (`1–18`), `otherRevenuePctGdp`, `isReserveCurrency`, `taxRates` (`income`, `corporate`, `consumption`), `budgetPctGdp` (`infrastructure`, `education`, `healthAndSocial`, `researchAndDev`, `defense`, `adminAndJustice`).
* `trade`: `exportsBillionsUsd`, `importsBillionsUsd`, `avgTariffRate`, `oilMiningExportShare`.
* `infrastructure`: `energy`, `transport`, `telecom` (`0–100`).
* `politics`: `socialStability`, `governmentApproval`, `startingSituation`.

### 5.2. Extensiones Planificadas (*Data-Driven* con defaults retrocompatibles)

| Fase | Nuevos Campos / Catálogos | Propósito |
| :--- | :--- | :--- |
| **Fase 3.5** | `security.securityIndex` (`0–100`), `structuralModifiers[]`, `journalEntries[]`, `DifficultyConfig` | Índice de Seguridad, lastres estructurales (*crippling debuffs* como el conflicto interno en Colombia), metas del *Journal*, crisis/derrota y dificultad. |
| **Fase 3.5** | `InboxMessage`, `InteractiveEventSchema` | *Buzón* estilo *Football Manager* (noticias, ministros, contagio externo) y eventos dinámicos con opciones y consecuencias. |
| **Fase 4** | `ResourceCatalog`, `CountryResourceProfile`, `IncentivePolicies` | Cadenas de recursos primarios y avanzados gobernados por estímulos indirectos (sin edificios privados). |
| **Fase 4** | `ParliamentState` (partidos, escaños, ideología), `MinisterCabinet` | Aprobación legislativa de reformas, soborno/lobby con riesgo de escándalo y delegación a Ministros IA. |
| **Fase 5** | `BilateralTrustMatrix`, `AllianceState`, `UnResolutionState`, `UnitTemplateSchema` | Confianza diplomática, alianzas militares, resoluciones/veto en la ONU y diseñador modular de armamento. |

---

## 6. Orden de Ejecución del Tick Mundial (`stepWorld`)

Cada llamada a `stepWorld()` ejecuta las fases en orden estricto para evitar dependencias circulares:

1. **Eventos y Estocasticidad:** Evalúa eventos históricos/dinámicos pendientes, aplica elecciones resueltas por el jugador en el *Buzón* y muestrea `rng`.
2. **Decisiones (Jugador + Ministros IA + IA Extranjera):** Aplica políticas del jugador (y sus Ministros delegados en Fase 4) y calcula decisiones de la IA para los países no controlados.
3. **Bloque Interno Pre-Comercio (por país en `countryOrder`):** `applyPolicies` $\rightarrow$ `stepDemographics` $\rightarrow$ `stepSecurity` (Fase 3.5) $\rightarrow$ `stepInfrastructure` $\rightarrow$ `stepInvestmentClimate` $\rightarrow$ `stepEconomy` (y recursos indirectos en Fase 4) $\rightarrow$ `stepLabor`.
4. **Mercados Globales y Comercio Bilateral:** `stepGlobalMarkets` (petróleo, demanda global, precios de recursos) $\rightarrow$ `stepWorldTrade` (matriz $13 \times 13$ conservativa, reservas y tipo de cambio).
5. **Bloque Interno Post-Comercio:** `stepInflation` $\rightarrow$ `stepFiscal` $\rightarrow$ `stepPolitics` (aprobación, estabilidad, Congreso en Fase 4).
6. **Evaluación de Crisis, *Journal*, *Buzón* y Derrota (Fase 3.5+):** Comprueba umbrales de crisis (default, estallido social, colapso), actualiza progreso de objetivos y modificadores estructurales, y genera mensajes/noticias del *Buzón*.
7. **Cierre de Tick:** Actualiza agregados mundiales, avanza `{ tick, year, month, week }` y devuelve `{ state, report }`.

---

## 7. Fórmulas Base y Mecanismos Clave

* **Infraestructura ($I_{k, t}$):** Depreciación por tick más inversión pública con rendimientos decrecientes $(1 - I_{k, t-1}/120)$ y penalización institucional.
* **Clima de Inversión ($V_t$):** 5 pilares ponderados (estabilidad, infraestructura, impuesto corporativo, riesgo país, educación/I+D) con inercia suavizada y penalización por baja seguridad o modificadores estructurales.
* **PIB Sectorial:** 5 sectores con matrices de sensibilidad propias ($\beta$) y acotamiento de crecimiento por tick; en Fase 4 se acopla al balance de oferta/demanda de recursos gobernados por estímulos indirectos.
* **Fiscalidad e Informalidad:** Base formal $= \text{PIB} \cdot (1 - 0.85 \cdot \text{Inf}_t)$; ingresos por renta, sociedades, consumo/IVA, rentas extractivas, aranceles y `otherRevenuePctGdp`.
* **Umbrales de Crisis (Fase 3.5):** En lugar de degradación puramente lineal, cruzar umbrales críticos sostenidos (ej. `bondYield10y` extremo + `debtToGdpRatio` insostenible, o `socialStability < 15` por $N$ semanas) dispara eventos de crisis aguda (cierre de crédito / default / moción de destitución) con condición de derrota si el jugador no logra contenerlos.