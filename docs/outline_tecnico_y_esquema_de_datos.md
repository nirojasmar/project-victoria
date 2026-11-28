# Outline Técnico y Esquema de Datos (MVP v0.1)

Este documento define la arquitectura técnica, las herramientas, el modelo de datos base y las fórmulas matemáticas del simulador macroeconómico y de gestión estatal desde la Fase 0 hasta el MVP jugable, manteniendo abierta la escalabilidad hacia las fases avanzadas (diseñador militar, mapas interactivos y *modding*).

## 1. Stack Tecnológico

La estrategia central es **TypeScript de punta a punta**, priorizando la velocidad de iteración en fórmulas económicas, la ergonomía para interfaces densas en datos (*dashboards*) y el desacople total entre simulación y presentación.

| Capa | Tecnología | Propósito |
| :--- | :--- | :--- |
| **Motor (*Headless*)** | TypeScript + Node.js | Simulación matemática pura, sin dependencias de navegador ni UI. |
| **Validación de Datos** | Zod | Validación estricta de los archivos JSON de países y configuraciones al cargar. |
| **Testing e Invariantes** | Vitest | Pruebas unitarias y simulaciones de estrés (120+ ticks) para detectar `NaN`, `Infinity` o colapsos irreales. |
| **Determinismo** | PRNG con semilla (`seedrandom` o `mulberry32`) | Garantiza partidas reproducibles y depuración exacta de errores. |
| **Interfaz (UI)** | React + Vite | Aplicación web rápida con *hot reload*. |
| **Estado de UI** | Zustand | Gestión ligera del estado en React evitando re-renderizados costosos al mover controles. |
| **Estilos y Componentes** | Tailwind CSS + shadcn/ui (Radix) | Sliders, pestañas, modales y **tooltips anidados** para explicar causa y efecto. |
| **Tablas y Gráficas** | TanStack Table + ECharts | Rankings ordenables, balanzas comerciales y series históricas/radar/sankey. |
| **Empaquetado (Futuro)** | Tauri (o Electron) | Distribución como aplicación de escritorio (ej. Steam) sin reescribir la UI. |
| **Mapas / 3D (Fase 5–6)** | MapLibre GL / D3-geo + Three.js | Mapa geopolítico coroplético/globo 3D y visor modular de armamento en paneles dedicados. |

> **Ruta de escape de rendimiento:** Si en fases avanzadas (mercados granulares, cientos de agentes o guerras complejas) TypeScript alcanzara un límite de rendimiento, el núcleo `engine` podrá reescribirse en **Rust compilado a WebAssembly (WASM)** sin modificar ni los JSON de datos ni la interfaz en React.

## 2. Arquitectura del Monorepo

El proyecto se organiza con **pnpm workspaces** para blindar el desacople entre la lógica de simulación y la interfaz gráfica:

```text
project-victoria/
├── package.json
├── pnpm-workspace.yaml
├── docs/                     # Documentos de desarrollo
├── packages/
│   ├── engine/               # Núcleo puro TS (sin APIs del DOM ni del navegador)
│   │   ├── src/
│   │   │   ├── schema/       # Esquemas Zod y tipos TypeScript (Country, WorldState, etc.)
│   │   │   ├── systems/      # Módulos por sistema (economy, fiscal, infra, trade, politics, ai)
│   │   │   ├── core/         # Función step(), PRNG y motor de trazabilidad
│   │   │   └── index.ts
│   │   └── tests/            # Pruebas de estrés e invariantes (Vitest)
│   └── data/                 # Archivos 100% data-driven del escenario 2022
│       ├── countries/        # usa.json, col.json, arg.json ... rdm.json
│       └── config/           # Constantes globales, parámetros de balance y precios base
└── apps/
    ├── cli/                  # Corredor de consola (simula 10 años en ms y exporta CSV/JSON)
    └── web/                  # Dashboard jugable (React + Vite + Web Worker para el motor)
```

## 3. Principios de Diseño del Motor

### 3.1. Motor como Función Pura

Cada tick mensual se ejecuta mediante una función pura sin efectos secundarios:

```ts
step(
  state: WorldState,
  decisions: Record<CountryId, PolicyDecisions>,
  rng: () => number
): StepResult
```

* **`StepResult`** devuelve `{ nextState, monthlyReport }`.
* Esto hace trivial el guardado/carga (serializar `WorldState` a JSON), el retroceso en pruebas y los tests de regresión.
* En la app web (`apps/web`), `step()` se ejecuta dentro de un **Web Worker** para que la interfaz nunca se congele.

### 3.2. Separación entre Estado Actual e Historial

Para evitar saturar la memoria del navegador en partidas largas:

* **`WorldState`:** Almacena únicamente la fotografía del mes en curso (estado de los 13 actores, variables globales y proyectos activos).
* **`HistorySeries`:** Estructura columnar ligera que guarda arreglos numéricos por indicador (`gdp: number[]`, `inflation: number[]`) para alimentar las gráficas de ECharts.
* **`CausalLog`:** Guarda el desglose de causas y efectos únicamente de los últimos 12 meses en ventana deslizante.

### 3.3. Trazabilidad Integrada (Anti-Caja Negra)

Las fórmulas no devuelven solo un número; devuelven un objeto `TrackedMetric` con sus contribuciones para alimentar los *tooltips* del dashboard de forma automática:

```ts
export interface Driver {
  id: string;        // Ej: "energy_deficit", "monetary_brake"
  label: string;     // Ej: "Déficit de infraestructura energética"
  delta: number;     // Ej: +0.012 (+1.2% anualizado)
}

export interface TrackedMetric {
  value: number;
  previous: number;
  drivers: Driver[]; // Ordenados por impacto absoluto
}
```

### 3.4. Invariantes en Integración Continua (CI)

Todo cambio en las fórmulas corre una batería automática de Vitest que simula 120 ticks para los 12 países bajo tres perfiles (inacción, impuestos extremos, deuda extrema) y falla si detecta:

* Cualquier valor `NaN`, `Infinity` o `-Infinity`.
* PIB, población o reservas negativas.
* Índices fuera de su rango `[0, 100]` o tasas fuera de sus límites lógicos.
* Descuadre en la balanza comercial mundial (la suma de exportaciones netas de los 12 países + RdM debe tender a cero).

### 3.5. Preparación Geográfica sin Acoplar Gráficos

* Cada país incluye desde el inicio su código **ISO 3166-1 alpha-3** (`COL`, `USA`, `JPN`) y un identificador de polígono (`mapFeatureId`) compatible con Natural Earth / GeoJSON.
* El bloque **Resto del Mundo (`RDM`)** se marca con `isAbstract: true` para que la UI lo muestre en un panel global y no intente dibujarlo en el mapa.

## 4. Convenciones Estrictas de Unidades

Para evitar errores de escala en las fórmulas económicas, **todo el motor y los archivos JSON** obedecen estas unidades sin excepción:

| Tipo de Magnitud | Unidad Estándar | Ejemplo |
| :--- | :--- | :--- |
| **Dinero (PIB, deuda, reservas, comercio)** | Miles de millones de USD (constantes de 2022) | `343.9` = USD $343.9B |
| **Población** | Millones de habitantes | `51.6` = 51.6 millones |
| **Tasas, impuestos, inflación, informalidad** | Decimales (`0.0` a `1.0+`) | `0.056` = 5.6% |
| **Índices de capacidad y estado** | Escala normalizada de `0` a `100` | `68.5` |
| **Tiempo** | Meses (`tick = 0` corresponde a enero de 2022) | `tick: 12` = enero 2023 |
| **Tasas anuales vs. mensuales** | En JSON se guardan **anualizadas**; el motor las convierte a tasa mensual al ejecutar el tick | Inflación `0.06` anual |

## 5. Diseño del Esquema JSON de Países (Escenario 2022)

Cada archivo en `packages/data/countries/{id}.json` define el estado inicial de un país con **~30 variables clave** agrupadas en 8 bloques lógicos. Agregar un nuevo país jugable solo requiere crear un archivo que cumpla este esquema y descontar su peso del archivo `rdm.json`.

### 5.1. Diccionario de Campos y Reglas de Validación

1. **`meta`**: Identificación, geografía y tipo de actor (`isAbstract`, `isPlayable`, `iso3`, `mapFeatureId`, `region`, `currencyCode`).
2. **`demographics`**: `population` (millones), `workingAgeRatio` (% población en edad de trabajar), `annualGrowthRate` (tasa de crecimiento demográfico anual) y `educationIndex` (0–100, productividad potencial de la fuerza laboral).
3. **`economy`**:
   * `gdp`: PIB inicial (en miles de millones USD 2022).
   * `sectors`: Distribución porcentual en **5 sectores** que **debe sumar `1.0`**:
     * `agriculture`: Agricultura, ganadería, silvicultura y pesca.
     * `oilAndMining`: Petróleo, gas, carbón y minería extractiva.
     * `industry`: Manufactura y construcción.
     * `services`: Comercio, finanzas, turismo, transporte y Estado.
     * `technology`: Software, telecomunicaciones, alta tecnología e I+D aplicada.
   * `inflationAnnual`: Inflación interanual (decimal).
   * `unemploymentRate`: Tasa de desempleo oficial (decimal).
   * `informalityRate`: Proporción de la fuerza laboral en empleo informal (`0.0` a `1.0`). Reduce la base gravable directa y afecta la productividad.
   * `interestRate`: Tasa de política monetaria del banco central (decimal).
   * `exchangeRateIndex`: Base `100` en enero 2022 (valores mayores indican depreciación de la moneda local).
4. **`fiscal`**:
   * `taxRates`: `income` (renta personas), `corporate` (empresas) y `consumption` (IVA/ventas).
   * `taxCollectionEfficiency`: `0` a `1` (captura eficiencia institucional y evasión fiscal adicional a la informalidad).
   * `debtToGdp`: Deuda pública como proporción del PIB (ej. `0.61` = 61%).
   * `foreignReserves`: Reservas internacionales en miles de millones USD.
   * `creditRating`: Escala numérica interna `0–100` (mapeable en UI a `AAA` hasta `D`) y `bondYieldAnnual` (costo anual de financiarse).
   * `budgetAllocation`: Distribución del gasto público como proporción del PIB inicial (`infrastructure`, `educationHealth`, `socialWelfare`, `rd`, `defense`, `administration`).
5. **`infrastructure`**: Tres índices `0–100` (`energy`, `transport`, `telecom`) que definen el techo productivo del país antes de sufrir cuellos de botella y sobrecostos.
6. **`investmentAndTrade`**:
   * `investmentClimate`: Índice `0–100` (seguridad jurídica, estabilidad regulatoria, facilidad de negocios).
   * `exportsAnnual` e `importsAnnual`: Flujos comerciales anuales iniciales (miles de millones USD).
   * `averageTariffRate`: Arancel promedio aplicado a importaciones (decimal).
   * `energySelfSufficiency`: Proporción de demanda energética cubierta internamente (`> 1.0` = exportador neto de energía; `< 1.0` = importador vulnerable a choques globales).
7. **`society`**:
   * `approvalRating`: Aprobación del gobierno (`0–100`).
   * `stability`: Estabilidad social e institucional (`0–100`).
   * `povertyRate`: Tasa de pobreza monetaria (`0` a `1`).
   * `corruptionIndex`: Nivel de corrupción (`0` = sin corrupción, `100` = corrupción extrema; penaliza la eficiencia de la inversión pública).

### 5.2. JSON Schema Formal (`country.schema.json`)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://simulador-pais.local/schemas/country.schema.json",
  "title": "CountryInitialProfile2022",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "meta",
    "demographics",
    "economy",
    "fiscal",
    "infrastructure",
    "investmentAndTrade",
    "society"
  ],
  "properties": {
    "schemaVersion": { "type": "string", "const": "0.1.0" },
    "meta": {
      "type": "object",
      "additionalProperties": false,
      "required": ["id", "name", "iso3", "mapFeatureId", "region", "currencyCode", "isPlayable", "isAbstract"],
      "properties": {
        "id": { "type": "string", "pattern": "^[a-z]{3}$" },
        "name": { "type": "string", "minLength": 2 },
        "iso3": { "type": ["string", "null"], "pattern": "^[A-Z]{3}$" },
        "mapFeatureId": { "type": ["string", "null"] },
        "region": { "type": "string" },
        "currencyCode": { "type": "string", "pattern": "^[A-Z]{3}$" },
        "isPlayable": { "type": "boolean" },
        "isAbstract": { "type": "boolean" }
      }
    },
    "demographics": {
      "type": "object",
      "additionalProperties": false,
      "required": ["population", "workingAgeRatio", "annualGrowthRate", "educationIndex"],
      "properties": {
        "population": { "type": "number", "exclusiveMinimum": 0 },
        "workingAgeRatio": { "type": "number", "minimum": 0.3, "maximum": 0.85 },
        "annualGrowthRate": { "type": "number", "minimum": -0.05, "maximum": 0.08 },
        "educationIndex": { "type": "number", "minimum": 0, "maximum": 100 }
      }
    },
    "economy": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "gdp",
        "sectors",
        "inflationAnnual",
        "unemploymentRate",
        "informalityRate",
        "interestRate",
        "exchangeRateIndex"
      ],
      "properties": {
        "gdp": { "type": "number", "exclusiveMinimum": 0 },
        "sectors": {
          "type": "object",
          "additionalProperties": false,
          "required": ["agriculture", "oilAndMining", "industry", "services", "technology"],
          "properties": {
            "agriculture": { "type": "number", "minimum": 0, "maximum": 1 },
            "oilAndMining": { "type": "number", "minimum": 0, "maximum": 1 },
            "industry": { "type": "number", "minimum": 0, "maximum": 1 },
            "services": { "type": "number", "minimum": 0, "maximum": 1 },
            "technology": { "type": "number", "minimum": 0, "maximum": 1 }
          }
        },
        "inflationAnnual": { "type": "number", "minimum": -0.1, "maximum": 5.0 },
        "unemploymentRate": { "type": "number", "minimum": 0, "maximum": 0.6 },
        "informalityRate": { "type": "number", "minimum": 0, "maximum": 0.95 },
        "interestRate": { "type": "number", "minimum": -0.02, "maximum": 2.0 },
        "exchangeRateIndex": { "type": "number", "exclusiveMinimum": 0 }
      }
    },
    "fiscal": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "taxRates",
        "taxCollectionEfficiency",
        "debtToGdp",
        "foreignReserves",
        "creditRating",
        "bondYieldAnnual",
        "budgetAllocation"
      ],
      "properties": {
        "taxRates": {
          "type": "object",
          "additionalProperties": false,
          "required": ["income", "corporate", "consumption"],
          "properties": {
            "income": { "type": "number", "minimum": 0, "maximum": 0.8 },
            "corporate": { "type": "number", "minimum": 0, "maximum": 0.7 },
            "consumption": { "type": "number", "minimum": 0, "maximum": 0.5 }
          }
        },
        "taxCollectionEfficiency": { "type": "number", "minimum": 0.1, "maximum": 1.0 },
        "debtToGdp": { "type": "number", "minimum": 0, "maximum": 4.0 },
        "foreignReserves": { "type": "number", "minimum": 0 },
        "creditRating": { "type": "number", "minimum": 0, "maximum": 100 },
        "bondYieldAnnual": { "type": "number", "minimum": 0, "maximum": 1.5 },
        "budgetAllocation": {
          "type": "object",
          "additionalProperties": false,
          "required": ["infrastructure", "educationHealth", "socialWelfare", "rd", "defense", "administration"],
          "properties": {
            "infrastructure": { "type": "number", "minimum": 0, "maximum": 0.3 },
            "educationHealth": { "type": "number", "minimum": 0, "maximum": 0.3 },
            "socialWelfare": { "type": "number", "minimum": 0, "maximum": 0.35 },
            "rd": { "type": "number", "minimum": 0, "maximum": 0.15 },
            "defense": { "type": "number", "minimum": 0, "maximum": 0.25 },
            "administration": { "type": "number", "minimum": 0, "maximum": 0.2 }
          }
        }
      }
    },
    "infrastructure": {
      "type": "object",
      "additionalProperties": false,
      "required": ["energy", "transport", "telecom"],
      "properties": {
        "energy": { "type": "number", "minimum": 0, "maximum": 100 },
        "transport": { "type": "number", "minimum": 0, "maximum": 100 },
        "telecom": { "type": "number", "minimum": 0, "maximum": 100 }
      }
    },
    "investmentAndTrade": {
      "type": "object",
      "additionalProperties": false,
      "required": ["investmentClimate", "exportsAnnual", "importsAnnual", "averageTariffRate", "energySelfSufficiency"],
      "properties": {
        "investmentClimate": { "type": "number", "minimum": 0, "maximum": 100 },
        "exportsAnnual": { "type": "number", "minimum": 0 },
        "importsAnnual": { "type": "number", "minimum": 0 },
        "averageTariffRate": { "type": "number", "minimum": 0, "maximum": 0.6 },
        "energySelfSufficiency": { "type": "number", "minimum": 0, "maximum": 5.0 }
      }
    },
    "society": {
      "type": "object",
      "additionalProperties": false,
      "required": ["approvalRating", "stability", "povertyRate", "corruptionIndex"],
      "properties": {
        "approvalRating": { "type": "number", "minimum": 0, "maximum": 100 },
        "stability": { "type": "number", "minimum": 0, "maximum": 100 },
        "povertyRate": { "type": "number", "minimum": 0, "maximum": 1 },
        "corruptionIndex": { "type": "number", "minimum": 0, "maximum": 100 }
      }
    }
  }
}
```

> **Validación adicional en Zod:** Además de las reglas de JSON Schema, el validador en `packages/engine` verificará mediante `.refine()` que `agriculture + oilAndMining + industry + services + technology === 1.0` (con tolerancia `1e-6`).

### 5.3. Ejemplos de Datos Iniciales (Enero 2022)

#### Ejemplo A: País Jugable — `packages/data/countries/col.json` (Colombia)

```json
{
  "schemaVersion": "0.1.0",
  "meta": {
    "id": "col",
    "name": "Colombia",
    "iso3": "COL",
    "mapFeatureId": "COL",
    "region": "South America",
    "currencyCode": "COP",
    "isPlayable": true,
    "isAbstract": false
  },
  "demographics": {
    "population": 51.6,
    "workingAgeRatio": 0.69,
    "annualGrowthRate": 0.008,
    "educationIndex": 58.0
  },
  "economy": {
    "gdp": 343.9,
    "sectors": {
      "agriculture": 0.085,
      "oilAndMining": 0.075,
      "industry": 0.210,
      "services": 0.590,
      "technology": 0.040
    },
    "inflationAnnual": 0.069,
    "unemploymentRate": 0.118,
    "informalityRate": 0.580,
    "interestRate": 0.04,
    "exchangeRateIndex": 100.0
  },
  "fiscal": {
    "taxRates": {
      "income": 0.19,
      "corporate": 0.35,
      "consumption": 0.19
    },
    "taxCollectionEfficiency": 0.58,
    "debtToGdp": 0.61,
    "foreignReserves": 58.5,
    "creditRating": 56.0,
    "bondYieldAnnual": 0.088,
    "budgetAllocation": {
      "infrastructure": 0.025,
      "educationHealth": 0.085,
      "socialWelfare": 0.065,
      "rd": 0.003,
      "defense": 0.031,
      "administration": 0.045
    }
  },
  "infrastructure": {
    "energy": 70.0,
    "transport": 44.0,
    "telecom": 66.0
  },
  "investmentAndTrade": {
    "investmentClimate": 56.0,
    "exportsAnnual": 57.1,
    "importsAnnual": 77.4,
    "averageTariffRate": 0.065,
    "energySelfSufficiency": 1.35
  },
  "society": {
    "approvalRating": 38.0,
    "stability": 55.0,
    "povertyRate": 0.366,
    "corruptionIndex": 61.0
  }
}
```

#### Ejemplo B: Entidad Amortiguadora — `packages/data/countries/rdm.json` (Resto del Mundo)

```json
{
  "schemaVersion": "0.1.0",
  "meta": {
    "id": "rdm",
    "name": "Resto del Mundo",
    "iso3": null,
    "mapFeatureId": null,
    "region": "Global",
    "currencyCode": "USD",
    "isPlayable": false,
    "isAbstract": true
  },
  "demographics": {
    "population": 5100.0,
    "workingAgeRatio": 0.65,
    "annualGrowthRate": 0.011,
    "educationIndex": 62.0
  },
  "economy": {
    "gdp": 36500.0,
    "sectors": {
      "agriculture": 0.065,
      "oilAndMining": 0.075,
      "industry": 0.250,
      "services": 0.540,
      "technology": 0.070
    },
    "inflationAnnual": 0.055,
    "unemploymentRate": 0.062,
    "informalityRate": 0.420,
    "interestRate": 0.035,
    "exchangeRateIndex": 100.0
  },
  "fiscal": {
    "taxRates": {
      "income": 0.22,
      "corporate": 0.23,
      "consumption": 0.14
    },
    "taxCollectionEfficiency": 0.72,
    "debtToGdp": 0.70,
    "foreignReserves": 4200.0,
    "creditRating": 70.0,
    "bondYieldAnnual": 0.045,
    "budgetAllocation": {
      "infrastructure": 0.035,
      "educationHealth": 0.095,
      "socialWelfare": 0.080,
      "rd": 0.015,
      "defense": 0.020,
      "administration": 0.040
    }
  },
  "infrastructure": {
    "energy": 68.0,
    "transport": 64.0,
    "telecom": 70.0
  },
  "investmentAndTrade": {
    "investmentClimate": 65.0,
    "exportsAnnual": 9800.0,
    "importsAnnual": 9650.0,
    "averageTariffRate": 0.05,
    "energySelfSufficiency": 1.02
  },
  "society": {
    "approvalRating": 55.0,
    "stability": 65.0,
    "povertyRate": 0.24,
    "corruptionIndex": 48.0
  }
}
```

## 6. Orden de Ejecución del Tick Mensual (`step`)

Para evitar dependencias circulares entre variables (ej. calcular impuestos antes del PIB), cada llamada a `step(state, decisions, rng)` ejecuta exactamente **8 fases secuenciales** sobre el estado del mes $t-1$ para producir el mes $t$:

1. **Políticas y Decisiones:** Se aplican los cambios del jugador y de la IA (impuestos, tasa de interés, asignación presupuestaria, aranceles).
2. **Infraestructura y Capacidad:** Se aplica el mantenimiento/desgaste mensual, se suma la inversión pública (penalizada por corrupción) y se calcula el techo productivo del país.
3. **Clima de Inversión:** Se recalcula qué tan atractivo es el país para el capital privado local y extranjero.
4. **Producción (PIB Sectorial):** Crecen o caen los 5 sectores según su dependencia específica de infraestructura, inversión, tasas reales y precios globales.
5. **Mercado Laboral e Informalidad:** El crecimiento del PIB y la carga tributaria ajustan el desempleo y la tasa de informalidad.
6. **Comercio Exterior y Tipo de Cambio:** Se resuelven exportaciones/importaciones entre los 12 países + RdM y se actualiza `exchangeRateIndex`.
7. **Inflación:** Se combinan inercia inflacionaria, presiones de demanda, costos energéticos, depreciación cambiaria y el freno de la tasa de interés real.
8. **Finanzas Públicas, Deuda y Estabilidad:** Se calcula la recaudación sobre la base formal, se pagan intereses de deuda, se actualiza el riesgo país y se recalcula la aprobación ciudadana y estabilidad social.

## 7. Fórmulas Matemáticas Base

Todas las tasas anuales se dividen entre 12 dentro del motor para operar en ticks mensuales. Los índices `[0, 100]` emplean funciones de saturación (`clamp`) y rendimientos decrecientes para evitar explosiones numéricas en simulaciones largas.

### 7.1. Infraestructura y Cuello de Botella ($I_{k, t}$)

Cada uno de los 3 índices de infraestructura ($E$: Energía, $T$: Transporte, $C$: Telecomunicaciones) evoluciona según el gasto público efectivo frente a su desgaste mensual ($\delta_k$):

$$I_{k, t} = \text{clamp}_{[0, 100]}\left( I_{k, t-1} - \delta_k + \alpha_k \cdot \frac{\text{GastoInfra}_{k, t}}{\text{PIB}_{t-1}} \cdot \left(1 - \frac{\text{Corrupción}_{t-1}}{200}\right) \cdot \left(1 - \frac{I_{k, t-1}}{120}\right) \right)$$

* El término $\left(1 - \frac{I_{k, t-1}}{120}\right)$ modela **rendimientos decrecientes**: subir de 30 a 40 cuesta mucho menos que subir de 85 a 95.
* El término de corrupción hace que un país con alta corrupción necesite más gasto público para obtener la misma mejora física.

### 7.2. Clima de Inversión ($V_t \in [0, 100]$)

Determina el flujo de capital privado hacia el país mediante una media ponderada de cinco pilares:

$$V_t = 0.25 \cdot \text{Estabilidad} + 0.25 \cdot \bar{I}_t + 0.20 \cdot (100 - \text{ImpCorp} \cdot 200) + 0.15 \cdot (100 - \text{RiesgoPaís}) + 0.15 \cdot \text{Educación/I+D}$$

### 7.3. Crecimiento Mensual del PIB por Sector ($g_{s, t}$)

Cada uno de los 5 sectores tiene una tasa tendencial base ($g_{\text{base}, s}$) ajustada por factores propios:

$$g_{s, t} = \frac{g_{\text{base}, s}}{12} + \beta_{\text{inv}, s} \cdot \left(\frac{V_t - 50}{1000}\right) + \beta_{\text{infra}, s} \cdot \text{BonoInfra}_{s, t} - \beta_{\text{tasa}, s} \cdot r_{\text{real}, t} + \text{Shock}_{s, t}$$

La diferenciación entre los 5 sectores se logra mediante sus matrices de sensibilidad ($\beta$):

| Sector | Infraestructura Crítica | Sensibilidad Principal |
| :--- | :--- | :--- |
| **Agricultura** | Transporte ($T$) | Costos logísticos, aranceles y estabilidad social. |
| **Petróleo y Minería** | Energía ($E$) + Transporte ($T$) | Precio global de energía/commodities y clima de inversión. |
| **Industria** | Energía ($E$) + Transporte ($T$) | Tasas de interés reales ($r_{\text{real}}$), energía barata y aranceles. |
| **Servicios** | Telecom ($C$) + Transporte ($T$) | Consumo interno (baja inflación y bajo desempleo). |
| **Tecnología** | Telecom ($C$) + Energía ($E$) | Gasto en I+D, inversión extranjera y baja informalidad. |

El PIB total del mes es la suma de los 5 sectores actualizados:

$$\text{PIB}_t = \sum_{s=1}^{5} \text{PIB}_{s, t-1} \cdot (1 + g_{s, t})$$

### 7.4. Mercado Laboral e Informalidad ($\text{Inf}_t$)

El desempleo responde al crecimiento del PIB real (Ley de Okun simplificada), mientras que la tasa de informalidad reacciona a la presión fiscal directa frente al crecimiento formal y la capacidad institucional:

$$\Delta \text{Inf}_t = \gamma_1 \cdot (\text{ImpCorp}_t + \text{ImpRenta}_t - \tau_{\text{neutro}}) - \gamma_2 \cdot g_{\text{formal}, t} - \gamma_3 \cdot \left(\frac{\text{GastoInstitucional}_t}{\text{PIB}_t}\right)$$

* Si los impuestos directos superan el umbral neutro ($\tau_{\text{neutro}}$) sin respaldo de crecimiento ni institucionalidad, la economía se informaliza progresivamente.

### 7.5. Recaudación Fiscal, Déficit y Riesgo País

La informalidad reduce directamente la base gravable de renta y empresas (aunque el sector informal sigue contribuyendo parcialmente al impuesto al consumo/IVA):

$$\text{BaseFormal}_t = \text{PIB}_t \cdot (1 - 0.85 \cdot \text{Inf}_t)$$

$$\text{Ingresos}_t = \frac{1}{12} \cdot \left( \text{BaseFormal}_t \cdot (\text{ImpRenta} \cdot w_r + \text{ImpCorp} \cdot w_c) + \text{PIB}_t \cdot \text{ImpConsumo} \cdot w_v + \text{RentasPetroleras}_t + \text{Aranceles}_t \right) \cdot \text{EficienciaFiscal}$$

* **`RentasPetroleras`:** Captura ingresos estatales directos derivados del sector `oilAndMining` (esencial para países como Arabia Saudí, Rusia y Colombia).
* **Déficit Mensual:** $\text{Déficit}_t = \text{Gastos}_t + \text{InteresesDeuda}_t - \text{Ingresos}_t$. Todo déficit positivo se suma a la deuda pública.
* **Tasa de Financiamiento y Riesgo País:** Crece de forma no lineal cuando la deuda supera el 60% del PIB o coexiste con alta inflación y déficit elevado:

$$\text{TasaDeuda}_t = r_{\text{USD}, t} + 0.02 \cdot \max\left(0, \frac{\text{Deuda}_t}{\text{PIB}_t} - 0.60\right)^2 + 0.5 \cdot \pi_t + 0.3 \cdot \max(0, \text{Déficit\%PIB}_t - 0.03)$$

### 7.6. Inflación Mensual ($\pi_t$)

Combina inercia de expectativas (70%) con presiones coyunturales del mes (30%) y el freno de la tasa de interés real:

$$\pi_{\text{anual}, t} = 0.70 \cdot \pi_{\text{anual}, t-1} + 0.30 \cdot \left( \pi_{\text{demanda}} + \pi_{\text{energía}} + \pi_{\text{cambiaria}} - \theta \cdot (r_{\text{BC}, t} - \pi_{\text{anual}, t-1}) \right)$$

* El freno monetario solo reduce la inflación cuando la tasa de interés real ($r_{\text{BC}, t} - \pi_{\text{anual}, t-1}$) es positiva.

### 7.7. Aprobación Ciudadana y Estabilidad Social

La aprobación reacciona rápido al bolsillo ciudadano; la estabilidad social tiene mayor inercia, pero caer por debajo de `30` dispara penalizaciones de fuga de capitales y protestas:

$$\Delta \text{Aprobación}_t = c_1 \cdot \Delta \text{PIBpc}_t - c_2 \cdot \max(0, \pi_t - 0.03) - c_3 \cdot \text{Desempleo}_t - c_4 \cdot \Delta \text{Impuestos}_t + c_5 \cdot \text{GastoSocial\%PIB}_t$$