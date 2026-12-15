# Calibración global — Fase 4 (v0.3)

**Fecha:** 2026-12-14
**Rama:** `f4-ola-5`
**Alcance:** simulación de 480 semanas (10 años) sobre los 12 países + `RDM` en modos `sandbox` e `historical_2022`, con semilla fija reproducible `calibracion-fase4`, para validar recursos v0.3, subsidios, reformas, elecciones y delegación de ministros IA.

## Metodología

- Configuración determinista: `stochastic.enabled = false` (se usa la misma configuración que `deterministicConfig()` de `packages/engine/tests/worldCalibration.test.ts`); las cotas evalúan la calibración estructural y no un shock aleatorio.
- Semilla base fija `calibracion-fase4`; cada escenario usa una etiqueta reproducible (`sandbox`, `historical`, `sandbox-sub`, `historical-sub`, `sandbox-ref`, `historical-ref`, `sandbox-cab`, `historical-cab`, `sandbox-full`, `historical-full`).
- 13 actores en todos los escenarios: ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA.
- Escenarios de estrés/sensibilidad:
  - **Base:** sin decisiones del jugador; la IA decide política económica habitual.
  - **Subsidios:** subsidio productivo de `0.02` (2% del PIB de cada país) sobre `machinery` durante las 480 semanas; costo fiscal = 2% del PIB por país, 0.02 agregado global reportado (suma de fracciones por país).
  - **Reformas:** se propone una ley por categoría distinta a la vigente y se ofrecen concesiones a todas las facciones mientras hay proyecto; sin nombramientos de gabinete. Se registran las promulgaciones efectivas y las elecciones que ocurren por el calendario institucional.
  - **Gabinete IA:** se nombran y delegan los 5 ministros (finanzas, banco central, industria/comercio, infraestructura/social, seguridad/defensa) en el tick 0; el gabinete actúa según su mandato por defecto (cada 4 semanas o en emergencia).
  - **Completa:** reformas + gabinete IA simultáneamente.
- Variables verificadas por tick: estado finito, precios de recursos en `[40, 250]`, conservación comercial (<1e-6), trayectorias macro de los 13 actores, deuda/PIB, aprobación, estabilidad, elecciones, promulgaciones y costo de subsidios.
- Verificación automatizada: `packages/engine/tests/worldCalibration.test.ts` (incluye nueva prueba de precios de los 8 recursos estrictamente dentro de `(40, 250)` y diferenciados), `worldResourceTrade.test.ts`, `worldInvariants.test.ts`, `worldContagion.test.ts`, `journal.test.ts`, `stepWorld.test.ts`, `cabinet.test.ts`, y `apps/web/tests/saveLoad.test.ts`.

## Correcciones de constantes

| Parámetro | Antes | Después | Razón verificada |
|---|---:|---:|---|
| `resources.production.shortagePenaltyStrength` | 1 | 0.2 | Con 1.0, la escasez de insumos llevaba la eficiencia al piso 0.2: `machinery` y `armaments` se saturaban en el techo 250 durante las 480 semanas por déficit estructural oferta/demanda. Con 0.2 la eficiencia plena bajo escasez es 0.8; ambos precios terminan en ~101.2 y ~100.0 (sandbox) dentro del rango interior. Se mantiene `minEfficiency = 0.2` para conservar el gradiente de escasez que exige `resources.test.ts`. |
| `cabinet.trade.maxResourceSubsidy` | 0.02 | 0.005 | Con 0.02 por recurso industrial (minerals, materials, machinery, electronics = 8% del PIB), el gabinete IA acumulaba subsidios de 8% del PIB, con espiral fiscal y deuda/PIB >40 en COL (y crisis de deuda en ARG/BRA). Con 0.005 el costo por país es 2% del PIB (4 × 0.005) y desaparece la espiral de deuda en los escenarios de gabinete/completa. |
| `cabinet.security.maxBudgetTotalShare` | 0.85 | 0.3 | Con 0.85, el ministro de seguridad con mandato `defense_deterrence` incrementaba defensa sin tope específico mientras el índice de seguridad seguía <65 (con emergencia semanal en COL), llegando a 39%–55% del PIB en ARG/BRA/COL y llevando la deuda/PIB de COL a 41.5. Con tope total 0.3, la defensa final queda entre 1.15% y 8.11% del PIB en los países relevantes y la deuda/PIB máxima es ~1.96 (ARG). |

Cambios complementarios: se añadió en `worldCalibration.test.ts` la prueba determinista de precios de recursos (`> 40`, `< 250`, dispersión mínima de 25 puntos) para ambos modos.

## Resultados globales

### Sandbox

| Escenario | PIB CAGR | Comercio CAGR | Comercio/PIB | Inflación | Tasa libre riesgo | Petróleo | Aprobación media | Estabilidad media | Elecciones | Promulgaciones | Subsidio total |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Base | 2.67% | 2.34% | 0.182 | 4.46% | 1.95% | 108.1 | 77.4 | 60.5 | 22 | 0 | 0.00% |
| Subsidios | 2.68% | 2.35% | 0.182 | 4.48% | 1.97% | 108.3 | 77.1 | 59.1 | 22 | 0 | 2.00% |
| Reformas | 2.80% | 2.47% | 0.182 | 4.52% | 1.98% | 108.2 | 77.8 | 70.0 | 22 | 365 | 0.00% |
| Gabinete IA | 3.05% | 2.00% | 0.169 | 4.18% | 1.96% | 110.6 | 76.2 | 68.6 | 22 | 0 | 2.00% |
| Completa | 3.25% | 2.17% | 0.169 | 4.21% | 1.96% | 110.2 | 79.1 | 74.8 | 22 | 365 | 2.00% |

### Historical_2022

| Escenario | PIB CAGR | Comercio CAGR | Comercio/PIB | Inflación | Tasa libre riesgo | Petróleo | Aprobación media | Estabilidad media | Elecciones | Promulgaciones | Subsidio total |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Base | 2.61% | 2.24% | 0.181 | 4.86% | 1.97% | 107.8 | 81.6 | 59.5 | 22 | 0 | 0.00% |
| Subsidios | 2.64% | 2.26% | 0.181 | 4.88% | 1.99% | 108.0 | 81.0 | 57.8 | 22 | 0 | 2.00% |
| Reformas | 2.74% | 2.36% | 0.181 | 4.93% | 2.00% | 107.9 | 82.3 | 70.1 | 22 | 365 | 0.00% |
| Gabinete IA | 3.08% | 1.96% | 0.168 | 4.39% | 1.97% | 109.6 | 83.1 | 68.4 | 22 | 0 | 2.00% |
| Completa | 3.20% | 2.08% | 0.168 | 4.44% | 1.98% | 109.7 | 83.6 | 76.8 | 22 | 365 | 2.00% |

Lectura: la calibración base mantiene PIB mundial 2.67% (sandbox) / 2.61% (historical) y comercio 2.34% / 2.24%; la tasa libre de riesgo se mantiene en 1.95% / 1.97%. Las reformas elevan la estabilidad media de 60.5 a 70.0 en sandbox (59.5 → 70.1 en historical) y el gabinete IA acelera el PIB a 3.05% / 3.08% con subsidio total de 2.00% del PIB. El escenario completo combina ambos: PIB 3.25% / 3.20%, estabilidad 74.8 / 76.8.

## Recursos v0.3 (480 semanas)

### Precios base por modo

**Sandbox:**

| Recurso | Precio inicial | Precio final | Mín. | Máx. | Capacidad | Producción | Demanda |
|---|---:|---:|---:|---:|---:|---:|---:|
| food | 100.0 | 72.1 | 72.1 | 100.0 | 1569.2 | 1333.8 | 1032.5 |
| energy | 100.0 | 71.0 | 71.0 | 100.0 | 2068.5 | 1758.3 | 1337.5 |
| minerals | 100.0 | 71.3 | 71.3 | 100.0 | 1955.3 | 1662.0 | 1271.0 |
| materials | 100.0 | 70.3 | 70.3 | 100.0 | 8957.6 | 7614.0 | 5736.0 |
| machinery | 100.0 | 101.2 | 100.3 | 124.2 | 9734.9 | 7041.3 | 6722.5 |
| pharma | 100.0 | 87.2 | 87.2 | 107.4 | 985.3 | 778.4 | 689.4 |
| electronics | 100.0 | 85.0 | 85.0 | 103.7 | 1083.7 | 882.0 | 771.0 |
| armaments | 100.0 | 100.0 | 100.0 | 114.4 | 7538.0 | 5830.5 | 5615.6 |

**Historical_2022:**

| Recurso | Precio inicial | Precio final | Mín. | Máx. | Capacidad | Producción | Demanda |
|---|---:|---:|---:|---:|---:|---:|---:|
| food | 100.0 | 72.3 | 72.3 | 100.0 | 1567.9 | 1332.7 | 1032.5 |
| energy | 100.0 | 71.2 | 71.2 | 100.0 | 2066.1 | 1756.2 | 1337.5 |
| minerals | 100.0 | 71.5 | 71.5 | 100.0 | 1953.0 | 1660.0 | 1271.0 |
| materials | 100.0 | 70.6 | 70.6 | 100.0 | 8929.7 | 7590.3 | 5736.0 |
| machinery | 100.0 | 101.7 | 100.3 | 124.4 | 9700.5 | 7017.0 | 6722.5 |
| pharma | 100.0 | 87.6 | 87.6 | 107.4 | 982.0 | 775.8 | 689.4 |
| electronics | 100.0 | 85.4 | 85.4 | 103.8 | 1080.1 | 879.0 | 771.0 |
| armaments | 100.0 | 100.6 | 100.2 | 114.6 | 7511.3 | 5810.1 | 5615.6 |

Los 8 recursos permanecen durante toda la corrida dentro de `(40, 250)` en todos los escenarios: mínimo observado 49.6, máximo observado 124.4. Los primarios (`food`, `energy`, `minerals`, `materials`) convergen alrededor de 70–72 (por crecimiento de capacidad superior a la demanda), mientras los bienes con mayor intensidad de insumos quedan diferenciados: `machinery` ~101.2, `pharma` ~87.2, `electronics` ~85.0, `armaments` ~100.0 en sandbox (valores casi idénticos en historical). No hay saturación sistemática en 250 ni en 40.

### Precio final por escenario (Sandbox / Historical_2022)

| Recurso | Base S / H | Subsidios S / H | Reformas S / H | Gabinete S / H | Completa S / H |
|---|---:|---:|---:|---:|---:|
| food | 72.1 / 72.3 | 72.2 / 72.3 | 71.5 / 71.6 | 72.0 / 71.7 | 71.1 / 71.2 |
| energy | 71.0 / 71.2 | 71.1 / 71.2 | 70.4 / 70.6 | 70.6 / 70.4 | 69.9 / 69.9 |
| minerals | 71.3 / 71.5 | 71.4 / 71.6 | 70.8 / 70.9 | 50.4 / 50.3 | 50.1 / 50.1 |
| materials | 70.3 / 70.6 | 70.4 / 70.7 | 69.7 / 69.9 | 49.8 / 49.9 | 49.6 / 49.7 |
| machinery | 101.2 / 101.7 | 80.7 / 81.0 | 99.9 / 100.4 | 58.8 / 58.9 | 58.5 / 58.6 |
| pharma | 87.2 / 87.6 | 87.5 / 87.9 | 86.4 / 86.7 | 85.7 / 86.0 | 84.9 / 85.2 |
| electronics | 85.0 / 85.4 | 85.3 / 85.6 | 84.1 / 84.5 | 54.0 / 54.1 | 53.8 / 53.9 |
| armaments | 100.0 / 100.6 | 99.3 / 99.9 | 98.7 / 99.2 | 89.9 / 90.2 | 88.8 / 89.2 |

### Comparativa por país — Base

**Sandbox:**

| País | PIB inicial (mm USD) | PIB año 10 (mm USD) | CAGR | Inflación | Desempleo | Deuda/PIB | Bono 10a | T. cambio | Reservas (mm USD) | Aprob. | Estab. | Crisis |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| ARG | 486.57 | 267.31 | -5.81% | 29.60% | 14.09% | 1.36 | 5.03% | 92.9 | 130.43 | 0.0 | 0.0 | social |
| BRA | 1670.65 | 1989.71 | 1.76% | 8.00% | 15.05% | 0.78 | 2.76% | 122.0 | 545.38 | 31.6 | 0.0 | — |
| CHN | 18201.69 | 22071.15 | 1.95% | 2.46% | 5.73% | 0.83 | 2.20% | 117.8 | 2406.44 | 100.0 | 51.6 | — |
| COL | 318.52 | 280.67 | -1.26% | 5.55% | 18.66% | 1.20 | 2.55% | 104.0 | 177.44 | 0.0 | 0.0 | social |
| DEU | 4355.25 | 5755.44 | 2.83% | 4.07% | 2.13% | 0.65 | 2.36% | 137.9 | 761.89 | 100.0 | 100.0 | — |
| ESP | 1461.25 | 1917.08 | 2.75% | 5.07% | 13.65% | 0.40 | 2.46% | 131.1 | 121.50 | 83.2 | 84.2 | — |
| GBR | 3194.56 | 4440.89 | 3.35% | 3.51% | 1.50% | 0.25 | 2.30% | 113.3 | 588.51 | 100.0 | 100.0 | — |
| JPN | 5225.93 | 6852.93 | 2.75% | 2.18% | 1.60% | 1.66 | 2.35% | 122.9 | 316.75 | 100.0 | 100.0 | — |
| MEX | 1316.56 | 1621.32 | 2.10% | 4.99% | 4.78% | 0.53 | 2.45% | 101.4 | 458.32 | 91.8 | 31.8 | — |
| RDM | 34331.49 | 46000.53 | 2.97% | 5.51% | 4.33% | 0.78 | 2.50% | 150.0 | 819.00 | 99.1 | 100.0 | reserves |
| RUS | 1829.21 | 2128.80 | 1.53% | 6.05% | 7.26% | 0.00 | 2.56% | 110.2 | 1108.07 | 100.0 | 21.7 | — |
| SAU | 982.67 | 1299.11 | 2.83% | 3.68% | 4.18% | 0.40 | 2.32% | 115.4 | 593.37 | 100.0 | 98.7 | — |
| USA | 23725.65 | 31734.07 | 2.95% | 4.44% | 3.67% | 0.82 | 1.95% | 117.3 | 4767.68 | 100.0 | 98.5 | — |

**Historical_2022:**

| País | PIB inicial (mm USD) | PIB año 10 (mm USD) | CAGR | Inflación | Desempleo | Deuda/PIB | Bono 10a | T. cambio | Reservas (mm USD) | Aprob. | Estab. | Crisis |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| ARG | 486.57 | 266.79 | -5.83% | 29.81% | 14.09% | 1.36 | 5.08% | 93.6 | 124.86 | 0.0 | 0.0 | social |
| BRA | 1670.65 | 1993.18 | 1.78% | 8.20% | 14.99% | 0.79 | 2.80% | 122.8 | 521.87 | 55.0 | 4.9 | — |
| CHN | 18201.69 | 21729.56 | 1.79% | 2.63% | 6.27% | 0.83 | 2.24% | 118.3 | 2445.00 | 100.0 | 44.5 | — |
| COL | 318.52 | 350.02 | 0.95% | 5.75% | 18.41% | 0.96 | 2.56% | 110.9 | 166.74 | 39.3 | 0.0 | — |
| DEU | 4355.25 | 5681.60 | 2.69% | 6.30% | 2.58% | 0.81 | 2.61% | 160.7 | 442.53 | 100.0 | 100.0 | — |
| ESP | 1461.25 | 1899.54 | 2.66% | 5.83% | 13.97% | 0.40 | 2.56% | 160.9 | 74.65 | 80.8 | 77.6 | reserves |
| GBR | 3194.56 | 4221.65 | 2.83% | 3.74% | 3.21% | 0.27 | 2.35% | 112.3 | 608.13 | 97.0 | 100.0 | — |
| JPN | 5225.93 | 6883.76 | 2.79% | 2.39% | 1.50% | 1.67 | 2.40% | 123.7 | 226.63 | 100.0 | 100.0 | — |
| MEX | 1316.56 | 1617.76 | 2.08% | 5.18% | 4.86% | 0.53 | 2.49% | 101.2 | 467.61 | 90.6 | 30.9 | — |
| RDM | 34331.49 | 45954.17 | 2.96% | 5.98% | 4.37% | 0.78 | 2.57% | 133.1 | 1689.72 | 97.6 | 100.0 | — |
| RUS | 1829.21 | 2120.92 | 1.49% | 6.24% | 7.39% | 0.00 | 2.60% | 117.8 | 951.32 | 100.0 | 20.7 | — |
| SAU | 982.67 | 1297.14 | 2.82% | 3.88% | 4.23% | 0.40 | 2.36% | 116.7 | 574.11 | 100.0 | 97.9 | — |
| USA | 23725.65 | 31654.81 | 2.93% | 4.63% | 3.75% | 0.83 | 1.97% | 118.4 | 4525.12 | 100.0 | 97.1 | — |

Lectura por arquetipo: USA/DEU/GBR/JPN/ESP crecen de forma estable (2.95% en USA, 2.83% en DEU en sandbox) con deuda/PIB contenida; CHN/MEX/SAU/RUS/COL muestran trayectorias diferenciadas; ARG sigue en crisis social con alta inflación (29.60%) y contracción, mientras COL en sandbox queda en crisis social (-1.26%) pero en historical crece 0.95%. `RDM` crece 2.97% / 2.96% con reservas positivas y crisis de reservas en sandbox.

## Escenario de subsidios productivos

Subsidio de 2% del PIB de cada país a `machinery` durante 480 semanas (`globalSubsidyPctGdp = 2.00%`).

### Respuesta de maquinaria y costo fiscal

| Escenario | Precio final S / H | Capacidad S / H | Producción S / H | Demanda S / H |
|---|---:|---:|---:|---:|
| Base | 101.2 / 101.7 | 9734.9 / 9700.5 | 7041.3 / 7017.0 | 6722.5 / 6722.5 |
| Subsidio 2% PIB (maquinaria) | 80.7 / 81.0 | 11435.7 / 11397.6 | 8200.5 / 8174.0 | 6722.5 / 6722.5 |

El subsidio aumenta la capacidad de maquinaria 17.5% en sandbox y 17.5% en historical, y la producción 16.5% / 16.5%, reduciendo el precio final de 101.2 a 80.7 (-20.3%) en sandbox. El costo fiscal se refleja en mayor deuda/PIB, especialmente en países con menor espacio fiscal:

| País | Deuda/PIB base S → subsidios S | Deuda/PIB base H → subsidios H | Crisis subsidios S / H |
|---|---:|---:|---|
| ARG | 1.36 → 1.65 | 1.36 → 1.65 | social / social |
| BRA | 0.78 → 0.85 | 0.79 → 0.86 | — / — |
| CHN | 0.83 → 0.88 | 0.83 → 0.87 | — / — |
| COL | 1.20 → 1.40 | 0.96 → 0.97 | social / — |
| DEU | 0.65 → 0.84 | 0.81 → 0.80 | — / — |
| ESP | 0.40 → 0.49 | 0.40 → 0.51 | — / reserves |
| GBR | 0.25 → 0.39 | 0.27 → 0.40 | — / — |
| JPN | 1.66 → 1.76 | 1.67 → 1.80 | — / — |
| MEX | 0.53 → 0.64 | 0.53 → 0.64 | — / — |
| RDM | 0.78 → 0.97 | 0.78 → 0.98 | reserves / — |
| RUS | 0.00 → 0.06 | 0.00 → 0.07 | — / — |
| SAU | 0.40 → 0.59 | 0.40 → 0.59 | — / — |
| USA | 0.82 → 0.97 | 0.83 → 0.98 | — / — |

Los crisis activas no cambian respecto de la base: el subsidio sostiene capacidad y producción, pero no resuelve los desequilibrios sociales/fiscales preexistentes de ARG/COL (ni la crisis de reservas de DEU/RDM). El PIB mundial pasa de 2.67% a 2.68% en sandbox y de 2.61% a 2.64% en historical.

## Escenario de reformas y ciclos electorales

Promulgaciones totales: 365 (idéntico en historical: 365); elecciones: 22 (22). Los 11 países con calendario electoral (democracias/híbridos) celebraron 2 elecciones en 480 semanas; CHN y SAU no tienen elecciones por su régimen.

| Indicador | Base S | Reformas S | Base H | Reformas H |
|---|---:|---:|---:|---:|
| PIB CAGR | 2.67% | 2.80% | 2.61% | 2.74% |
| Comercio CAGR | 2.34% | 2.47% | 2.24% | 2.36% |
| Inflación | 4.46% | 4.52% | 4.86% | 4.93% |
| Aprobación media | 77.4 | 77.8 | 81.6 | 82.3 |
| Estabilidad media | 60.5 | 70.0 | 59.5 | 70.1 |
| Elecciones | 22 | 22 | 22 | 22 |
| Promulgaciones | 0 | 365 | 0 | 365 |
| Subsidio total | 0.00% | 0.00% | 0.00% | 0.00% |

**Promulgaciones y elecciones por país (sandbox):**

| País | Promulgaciones | Elecciones | ActiveLaws finales (categorías distintas) |
|---|---:|---:|---:|
| ARG | 26 | 2 | 6 |
| BRA | 26 | 2 | 6 |
| CHN | 35 | 0 | 6 |
| COL | 26 | 2 | 6 |
| DEU | 26 | 2 | 6 |
| ESP | 26 | 2 | 6 |
| GBR | 26 | 2 | 6 |
| JPN | 26 | 2 | 6 |
| MEX | 26 | 2 | 6 |
| RDM | 35 | 2 | 6 |
| RUS | 26 | 2 | 6 |
| SAU | 35 | 0 | 6 |
| USA | 26 | 2 | 6 |

Las reformas mejoran la estabilidad media (60.5 → 70.0 en sandbox; 59.5 → 70.1 en historical) y el PIB mundial (+0.13 pp sandbox, +0.13 pp historical) sin desbalancear precios de recursos ni deuda/PIB. Las crisis sociales de ARG y COL persisten porque las reformas no sustituyen la dinámica estructural de deuda/inflación/informalidad de esos países.

## Escenario de delegación de ministros IA (Gabinete)

Se nombraron y delegaron los 5 ministros en los 13 actores (5 ministros delegados por país), sin reformas. Costo de subsidios del gabinete: 2.00% del PIB por país (4 recursos industriales × 0.005).

| País | CAGR S / H | Inflación S / H | Deuda/PIB S / H | Aprob. S / H | Estab. S / H | Crisis S / H |
|---|---:|---:|---:|---:|---:|---|
| ARG | -5.51% / -5.51% | 25.91% / 26.03% | 1.96 / 1.96 | 0.0 / 0.0 | 0.0 / 0.0 | reserves+social / reserves+social |
| BRA | -4.13% / 2.35% | 7.34% / 7.37% | 1.67 / 0.85 | 0.0 / 62.0 | 0.0 / 10.4 | social / — |
| CHN | 2.46% / 2.29% | 2.86% / 2.93% | 0.86 / 0.87 | 100.0 / 100.0 | 66.0 / 59.1 | — / — |
| COL | -6.13% / 1.54% | 5.04% / 5.22% | 1.69 / 0.91 | 0.0 / 31.2 | 0.0 / 0.0 | social / — |
| DEU | 3.39% / 3.22% | 4.31% / 6.05% | 0.72 / 0.75 | 100.0 / 100.0 | 100.0 / 100.0 | reserves / reserves |
| ESP | 3.32% / 3.25% | 4.68% / 5.30% | 0.39 / 0.40 | 90.7 / 88.7 | 93.2 / 87.3 | — / — |
| GBR | 3.99% / 3.41% | 3.79% / 3.97% | 0.29 / 0.31 | 100.0 / 100.0 | 100.0 / 100.0 | — / — |
| JPN | 3.31% / 3.34% | 2.64% / 2.71% | 1.45 / 1.51 | 100.0 / 100.0 | 100.0 / 100.0 | — / — |
| MEX | 3.29% / 3.27% | 5.19% / 5.25% | 0.69 / 0.71 | 100.0 / 99.3 | 100.0 / 100.0 | — / — |
| RDM | 3.30% / 3.30% | 4.46% / 4.57% | 0.75 / 0.75 | 100.0 / 99.7 | 100.0 / 100.0 | reserves / reserves |
| RUS | 2.14% / 2.10% | 5.96% / 6.07% | 0.30 / 0.33 | 100.0 / 100.0 | 32.7 / 31.8 | — / — |
| SAU | 3.67% / 3.65% | 3.96% / 4.07% | 0.40 / 0.40 | 100.0 / 100.0 | 100.0 / 100.0 | — / — |
| USA | 3.43% / 3.41% | 4.57% / 4.67% | 0.77 / 0.77 | 100.0 / 100.0 | 100.0 / 100.0 | — / — |

**Políticas finales seleccionadas (sandbox / historical):**

| País | Defensa (% PIB) S / H | Ingreso / Corporativo / Consumo S | Tarifa media S | Tasa banco central S | Subsidio recursos (% PIB) S |
|---|---:|---:|---:|---:|---:|
| ARG | 2.89% / 2.89% | 10.0% / 30.0% / 50.1% | 8.00% | 42.52% | 2.00% |
| BRA | 1.15% / 1.15% | 30.8% / 34.0% / 30.0% | 8.00% | 6.58% | 2.00% |
| COL | 8.11% / 7.30% | 5.0% / 35.0% / 47.4% | 8.00% | 1.53% | 2.00% |
| DEU | 1.30% / 2.30% | 21.4% / 30.0% / 19.0% | 8.00% | 5.45% | 2.00% |
| ESP | 1.37% / 1.37% | 29.8% / 23.2% / 21.0% | 8.00% | 4.02% | 2.00% |
| JPN | 1.03% / 2.00% | 35.0% / 30.6% / 10.0% | 8.00% | 2.81% | 2.00% |
| RDM | 1.80% / 1.80% | 16.8% / 23.0% / 23.6% | 8.00% | 6.12% | 2.00% |
| USA | 3.40% / 3.40% | 35.0% / 21.0% / 0.0% | 8.00% | 6.30% | 2.00% |

Lectura: la delegación acelera el PIB (3.05% sandbox, 3.08% historical) y mantiene la inflación contenida (4.18% / 4.39%), con deuda/PIB sin espiral (máximo 1.96 en sandbox y 1.96 en historical). Sin embargo, ARG y COL siguen en crisis social y con contracción en sandbox (-5.51% y -6.13%); en historical COL crece 1.54% y BRA 2.35% sin crisis. Persisten las crisis de reservas de DEU/RDM y la crisis social de BRA en sandbox. Los precios de recursos del gabinete quedan interiores (~50–90) sin saturación.

## Escenario completo (Reformas + Gabinete IA)

| País | CAGR S / H | Inflación S / H | Deuda/PIB S / H | Aprob. S / H | Estab. S / H | Crisis S / H |
|---|---:|---:|---:|---:|---:|---|
| ARG | -5.31% / -5.31% | 25.88% / 26.03% | 1.92 / 1.92 | 0.0 / 0.0 | 0.0 / 0.0 | reserves+social / reserves+social |
| BRA | 2.39% / 2.49% | 7.24% / 7.37% | 0.86 / 0.85 | 36.1 / 64.7 | 2.1 / 37.2 | — / — |
| CHN | 2.62% / 2.45% | 2.89% / 2.99% | 0.84 / 0.85 | 100.0 / 100.0 | 98.4 / 91.4 | — / — |
| COL | -5.92% / 1.61% | 5.04% / 5.18% | 1.66 / 0.91 | 0.0 / 34.3 | 0.0 / 0.0 | social / — |
| DEU | 3.46% / 3.29% | 4.32% / 6.17% | 0.71 / 0.73 | 100.0 / 100.0 | 100.0 / 100.0 | reserves / reserves |
| ESP | 3.45% / 3.38% | 4.65% / 5.30% | 0.37 / 0.37 | 92.3 / 88.4 | 100.0 / 100.0 | — / reserves |
| GBR | 4.10% / 3.51% | 3.79% / 4.02% | 0.27 / 0.30 | 100.0 / 100.0 | 100.0 / 100.0 | — / — |
| JPN | 3.40% / 3.44% | 2.60% / 2.75% | 1.43 / 1.48 | 100.0 / 100.0 | 100.0 / 100.0 | — / — |
| MEX | 3.41% / 3.39% | 5.20% / 5.35% | 0.68 / 0.68 | 100.0 / 100.0 | 100.0 / 100.0 | — / — |
| RDM | 3.42% / 3.41% | 4.47% / 4.62% | 0.73 / 0.73 | 100.0 / 100.0 | 100.0 / 100.0 | reserves / reserves |
| RUS | 2.31% / 2.26% | 5.98% / 6.13% | 0.28 / 0.30 | 100.0 / 100.0 | 71.4 / 69.2 | — / — |
| SAU | 3.86% / 3.84% | 3.98% / 4.13% | 0.39 / 0.39 | 100.0 / 100.0 | 100.0 / 100.0 | — / — |
| USA | 3.55% / 3.53% | 4.58% / 4.73% | 0.81 / 0.81 | 100.0 / 100.0 | 100.0 / 100.0 | — / — |

Completa logra el mayor PIB mundial (3.25% / 3.20%) y la mayor estabilidad media (74.8 / 76.8), con 365 promulgaciones y 22 elecciones. BRA pasa a crecer 2.39% sandbox / 2.49% historical sin crisis; COL mejora en historical (+1.61%) pero sigue en crisis social y contracción en sandbox (-5.92%); ARG mantiene crisis social/reservas y contracción (~-5.31%).

## Limitaciones conocidas

- **ARG y COL:** la crisis social y la contracción de ARG (y de COL en sandbox) son estructurales del modelo base; ni reformas ni gabinete IA las eliminan en 480 semanas. En historical, COL y BRA evolucionan positivamente con reformas/gabinete, pero en sandbox el gabinete empeora la trayectoria de COL y BRA respecto de la base.
- **Crisis de reservas:** DEU, RDM (y ESP en historical en algunos escenarios) activan crisis de reservas a 480 semanas pese a macro saludable; es una limitación conocida del subsistema fiscal/externo que no se corrigió en esta tarea para no alterar la calibración macro validada.
- **Subsidios:** el escenario de subsidios es una sensibilidad agregada (2% PIB a maquinaria en los 13 países); no modela captura política ni capacidad de ejecución diferenciada.
- **Reformas:** el helper de estrés propone siempre la primera ley distinta por categoría y ofrece todas las concesiones; los conteos de 365 promulgaciones reflejan ese patrón de prueba, no una estrategia óptima de gobierno.
- **Gabinete IA:** el mandato por defecto es intervencionista (`industrial_promotion`, `defense_deterrence`); la calibración acota subsidio y gasto de seguridad, pero la política óptima por país no está modelada. El costo de subsidio es un porcentaje fijo del PIB por país en el escenario de gabinete.
- **Estocasticidad:** estas corridas son deterministas para aislar la calibración; las pruebas de invariantes y determinismo estocástico existentes (`worldInvariants.test.ts`) siguen pasando con estocasticidad activa.

## Verificación ejecutada

- `pnpm typecheck`: 0 errores (engine, cli, web).
- `pnpm test`: 1024 pruebas aprobadas — engine 680 pruebas / 44 archivos, CLI 27 pruebas / 1 archivo, web 317 pruebas / 27 archivos.
- `pnpm --filter @victoria/web build`: build de Vite exitoso (971 módulos; solo advertencias preexistentes de comentarios PURE de Zod y tamaño de chunk).
- Pruebas dirigidas de calibración/invariantes: `worldCalibration.test.ts`, `worldResourceTrade.test.ts`, `worldContagion.test.ts`, `worldInvariants.test.ts`, `journal.test.ts`, `stepWorld.test.ts`, `cabinet.test.ts`, `resources.test.ts` y `apps/web/tests/saveLoad.test.ts` aprobadas.
