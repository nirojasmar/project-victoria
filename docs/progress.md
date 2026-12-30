# Progreso del proyecto --- Project Victoria

**Última actualización:** 2026-12-30
**Propósito de este archivo:** llevar trazabilidad del avance importante y dejar el contexto
necesario para que cualquier persona o agente que llegue al proyecto entienda dónde estamos, qué
está decidido, qué está verificado y qué falta.

**Cómo mantenerlo:**

-   Actualizarlo al cerrar cada hito, decisión o hallazgo relevante (no por cada commit).
-   Añadir entradas nuevas a la bitácora (sección 3) con fecha; no reescribir las anteriores.
-   Distinguir siempre entre lo **verificado** (con evidencia) y lo **supuesto** o provisional.
-   Los documentos de diseño (`docs/`) dicen *qué se quiere construir*; este archivo dice *qué se ha
    hecho y qué se sabe*.

## 1. Resumen

Project Victoria es un simulador macroeconómico y de gestión estatal. La idea central es poner al jugador al mando de un país real y hacer que sus decisiones —sobre impuestos, gasto, infraestructura y política monetaria— produzcan consecuencias económicas y sociales comprensibles a lo largo del tiempo.

El proyecto prioriza una simulación coherente y explicable antes que los gráficos: gobernar debe implicar decisiones con costos, demoras y efectos en cadena, no solo aumentar indicadores.

Documentos de diseño:

-   [`docs\plans\diseno_capa_1_neoworld.md`](docs/plans/diseno_capa_1_neoworld.md)
-   [`docs\plans\neoworld_gdd.md`](docs/plans/neoworld_gdd.md)
-   [`docs\plans\plan_de_ejecucion_capa_1.md`](docs/plans/plan_de_ejecucion_capa_1.md)

## 2. Estado por fase del roadmap

| Fase | Estado | Notas |
| --- | --- | --- |
| 0. Cimientos, Diseño Matemático y Datos | Terminada | Monorepo configurado, perfiles de datos inicializados y fórmulas matemáticas definidas. |
| 1. Motor headless de un país | Terminada | Motor determinista + CLI de 10 años con tabla, CSV y JSON. Verificado con 204 tests. Falta fusionar `fase-1` a `main`. |
| 2. Mundo interconectado e IA básica | Terminada | 13 entidades (12 países + `RDM`), comercio bilateral, mercados globales, eventos 2022, IA por reglas y simulación mundial en consola. Verificado con 405 tests al cierre (382 engine + 23 CLI) y 1 `it.fails` documentado, con calibración global a 120 y 240 meses. |
| 3. Dashboard jugable — MVP v0.1 | Terminada | `@victoria/web` con motor en Web Worker, selección de país, KPIs con desglose causal, paneles de gestión, gráficas, comercio, guardado/carga y flujo completo de 120 meses. Verificado con 578 tests en total. |
| 3.5. Jugabilidad, ritmo semanal, crisis y *Buzón* — v0.2 Jugable | Terminada | Calendario semanal de 480 ticks (10 años), dificultad, seguridad, modificadores estructurales, *Journal*, crisis/derrota, eventos interactivos, *Buzón*, precisión numérica y guardado `v0.2.0`. Verificado con 801 tests. Cierre formal el 2026-12-07. |
| 3.6. Pulido, persistencia, balance y onboarding — v0.2.2 | Terminada | Persistencia escalable en IndexedDB (`v0.3.0` compacto y migrador `0.2.0 → 0.3.0`), eventos históricos 2022–2026, derrota recalibrada, rebalanceo de seguridad y dificultad, previsión *What-If*, cadenas de eventos ramificadas, *Spotlight* y *Partida Tutorial*. Verificado con 889 tests. Cierre formal el 2026-12-11. |
| 4. Profundidad socioeconómica y política — v0.3 | Terminada | 8 recursos con control indirecto, Congreso de reformas macro y elecciones, Gabinete de 5 ministros IA, guardado `v0.4.0` con migración desde `0.2.0`/`0.3.0` y calibración global a 480 semanas. Verificado con 1024 tests (680 engine + 27 CLI + 317 web). Cierre formal el 2026-12-14. |
| Capa 1 — NeoWorld Core Graybox | Completada (Olas 0–5) — Playtest Gate pendiente | Ramas `neoworld-capa-1` y `c1-ola-0` a `c1-ola-4` fusionadas. Escenario Año 2000, horizonte 2000–2200, controles discretos, regiones/ciudades, megaproyectos, reformas macro, política v2 y gabinete v2. Calibración a 20 y 200 años en `docs/calibracion_neoworld_capa1.md`; el Playtest Gate hacia Capa 2 está pendiente de sesión humana. |
| Capa 2 — Escritorio Tauri, Mapa WebGL, HUD de Juego, Geopolítica y Ciencia | Completada (Olas 0–6) | Rama `neoworld-capa-2` / `c2-ola-6`. Motor completo v2.1 (tecnología híbrida, 5 recursos estratégicos, diplomacia/Ciber, 28 Megaproyectos Únicos), escritorio Tauri v2, Mapa WebGL offline, HUD perimetral con paneles `@container` y vistas de presupuesto de obras, integración web y E2E Playwright 1280×720/1920×1080 con 0 peticiones externas. Calibración 20/75/200 años en `docs/calibracion_neoworld_capa2.md` (2026-12-30). Verificado con 1329 tests (1001 engine + 27 CLI + 301 web), 2 tests E2E, build web y 2 tests Rust. |
| 5--6 | No iniciadas | I+D/defensa y expansión global. |

### 2.1. Qué quedó implementado en Fase 1

La Fase 1 siguió el plan de `docs/plans/plan_de_ejecucion_fase_1.md` en cinco olas, todas cerradas:

1. Contratos, esquemas Zod y cimientos del motor.
2. Sistemas de economía real (demografía, infraestructura, clima de inversión, economía, laboral).
3. Comercio, inflación, finanzas públicas y política.
4. Orquestador `step()`, historial columnar y CLI runner.
5. Invariantes, pruebas de estrés y calibración inicial.

El resultado es un motor TypeScript puro, sin DOM ni acceso a disco en `core/` ni en `systems/`, con estado inmutable entre ticks y números deterministas a partir de una semilla. El CLI simula un país durante 120 meses y entrega tabla anual, CSV y JSON.

### 2.2. Estructura y puntos de entrada

| Ruta | Contenido |
| --- | --- |
| `packages/data/` | 13 perfiles de país en JSON (`countries/`) y `events_2022.json`. |
| `packages/engine/src/index.ts` | API pública del motor; reexporta todo lo necesario para consumirlo. |
| `packages/engine/src/config/constants.ts` | `ENGINE_CONFIG`: todos los coeficientes calibrables en un solo lugar. |
| `packages/engine/src/schema/` | `CountryProfileSchema` (Zod estricto) y tipos del estado de simulación. |
| `packages/engine/src/core/` | `math`, `rng`, `tracked`, `initState`, `step`, `history`, `runner`. |
| `packages/engine/src/systems/` | `policies`, `demographics`, `infrastructure`, `investment`, `economy`, `labor`, `trade`, `inflation`, `fiscal`, `politics`. |
| `packages/engine/tests/` | Unitarios por sistema + `invariants`, `stressAndCausality`, `calibration`. |
| `apps/cli/src/index.ts` | Runner de línea de comandos (`@victoria/cli`). |
| `docs/calibracion_fase1.md` | Cambios de constantes y resultados numéricos de la calibración. |

Flujo de un tick (`core/step.ts`), en orden estricto:

1. Políticas económicas y demografía.
2. Infraestructura (desgaste + inversión).
3. Clima de inversión.
4. Crecimiento sectorial y PIB.
5. Mercado laboral (desempleo e informalidad).
6. Comercio exterior, reservas y tipo de cambio.
7. Inflación.
8. Resultado fiscal, deuda, bono y política (aprobación, estabilidad).

`runSimulation(profile, { months, seed, policyProvider })` devuelve `{ finalState, history, lastReport }`; `history` tiene `months + 1` puntos y 14 series paralelas.

### 2.3. Comandos verificados

```bash
pnpm typecheck                          # engine + cli, 0 errores
pnpm test                               # 204 tests (196 engine + 8 cli)
pnpm sim -- --country COL --months 120  # tabla anual 2022-2032
pnpm sim -- --country ARG --months 120 --csv arg.csv
pnpm sim -- --country USA --months 120 --json usa.json
```

Flags del CLI: `--country` (tres letras, por defecto `COL`), `--months` (por defecto `120`), `--seed` (por defecto `42`), `--csv`, `--json`, `--help`. La tabla muestra año, PIB, crecimiento anual, inflación, desempleo, informalidad, deuda/PIB, bono a 10 años y aprobación, más los tres drivers principales de inflación y PIB del último mes.

### 2.4. Evidencia de cierre (2026-11-29)

-   `pnpm typecheck`: correcto, 0 errores.
-   `pnpm test`: 196 tests del motor y 8 del CLI, todos pasados.
-   `tests/invariants.test.ts` recorre los 12 países jugables durante 120 ticks y comprueba en cada uno: números finitos, PIB y población positivos, deuda y reservas no negativas, participaciones sectoriales que suman 1, índices en rango y determinismo exacto entre dos corridas con la misma semilla.
-   `tests/stressAndCausality.test.ts` cubre impuestos al 70 %, impuestos a 0, gasto al 85 % en todas las partidas y tasas de interés extremas sin romper invariantes; además verifica direcciones causalmente esperadas (subir la tasa baja la inflación, invertir en infraestructura mejora los índices, subir el impuesto corporativo deteriora el clima de inversión y la formalidad, la disciplina fiscal reduce la deuda).
-   Simulación de referencia `COL`, 120 meses, seed 42: PIB 318.5 → 395.9 mil millones USD (2.2 % anual), inflación 5.6 %, desempleo 14.1 %, informalidad 67.2 %, deuda/PIB 76.8 %, bono 2.1 %, aprobación 28.7.

### 2.5. Calibración y límites conocidos

Resultados de referencia a 120 meses con seed 42 (detalle en `docs/calibracion_fase1.md`):

| País | PIB inicial → final (MM USD) | CAGR | Inflación final | Deuda/PIB | Bono 10a |
| --- | --- | --- | --- | --- | --- |
| USA | 23 725.7 → 31 806.6 | 2.97 % | 8.4 % | 197.4 % | 3.8 % |
| DEU | 4 355.3 → 5 848.4 | 2.99 % | 3.4 % | 24.5 % | 1.8 % |
| COL | 318.5 → 395.9 | 2.20 % | 5.6 % | 76.8 % | 2.1 % |
| ARG | 486.6 → 608.0 | 2.25 % | 40.2 % | 101.7 % | 5.6 % |

Limitaciones aceptadas para Fase 1 (no son fallos de los tests, sino resultados del modelo):

-   `fiscal.revenueWeights` es único para todos los países. USA gasta 45.25 % del PIB con IVA 0 y depende de renta; un vector que lo mantiene solvente deja superávit primario en los demás. Calibrar por país está fuera del alcance de la fase.
-   USA acumula deuda hasta ~197 % del PIB y su índice de tipo de cambio deriva a ~575 en 10 años.
-   El plan de estabilización de ARG baja la inflación a 28.6 % y la deuda a 68 %, pero deja reservas en 0 y un índice cambiario de 6.4 (apreciación extrema).
-   El generador aleatorio (`createRng`) es determinista y está inyectado en `step`, pero **ningún sistema lo consume todavía**: la simulación es determinista incluso sin semilla. La semilla queda lista para choques de Fase 2.
-   El comercio es unilateral (un país contra un entorno global), no bilateral; el módulo está preparado para extenderse en Fase 2.
-   `apps/web` está vacío: el script raíz `pnpm dev` apunta a `@victoria/web`, que aún no existe.

### 2.6. Qué quedó implementado en Fase 2

La Fase 2 siguió el plan de ejecución en seis olas (0 a 5), todas cerradas:

0. Cierre de deudas técnicas de Fase 1: clima de inversión unificado de cinco pilares y recuperación
   de estabilidad social, modelo fiscal basado en datos (`otherRevenuePctGdp`, `isReserveCurrency`)
   con reactivación del IVA, ancla cambiaria por PPA y cuenta de capital, y reequilibrio de inflación.
1. Contratos mundiales (`WorldState`, `CountryRuntimeState`, decisiones y reportes), matriz de
   comercio inicial e historial global columnar.
2. Mercados globales endógenos (tasa libre de riesgo, demanda y precio del petróleo) y comercio
   bilateral conservativo entre las 13 entidades.
3. Estocasticidad determinista por RNG y catálogo de eventos históricos de 2022.
4. IA económica v1 por reglas: regla de Taylor, consolidación fiscal, estímulo, aranceles e
   inversión en infraestructura.
5. Orquestador `stepWorld`, ejecutor `runWorldSimulation`, modo `--world` del CLI, invariantes y
   contagio mundial, y calibración global.

Puntos de entrada nuevos:

| Ruta | Contenido |
| --- | --- |
| `packages/engine/src/core/initWorldState.ts` | Construcción del estado mundial de 13 entidades. |
| `packages/engine/src/core/stepWorld.ts` | Tick mundial: eventos, IA, bloques internos, mercados y comercio. |
| `packages/engine/src/core/worldRunner.ts` | `runWorldSimulation(profiles, opciones)`. |
| `packages/engine/src/core/worldHistory.ts` | Historial global y por país. |
| `packages/engine/src/systems/globalMarkets.ts` | Tasa libre de riesgo, demanda agregada y petróleo. |
| `packages/engine/src/systems/worldTrade.ts` | Flujos bilaterales, aranceles y competitividad. |
| `packages/engine/src/systems/events.ts` | Eventos históricos y shocks sectoriales. |
| `packages/engine/src/systems/worldTradeInit.ts` | Matriz comercial bilateral inicial (gravedad + IPF). |
| `packages/engine/src/systems/stochastic.ts` | Shocks deterministas de petróleo, demanda y sectores. |
| `packages/engine/src/systems/ai.ts` | Política monetaria, fiscal, arancelaria y de infraestructura. |
| `packages/engine/src/schema/worldState.ts` | Tipos TypeScript del mundo y utilidades de matrices de comercio y fricción. |
| `packages/engine/src/schema/worldEvents.ts` | Esquemas Zod del catálogo de eventos y sus efectos. |
| `apps/cli/src/index.ts` | Modo `--world` con tabla, CSV, JSON y eventos. |

### 2.7. Comandos verificados de Fase 2

```bash
pnpm typecheck
pnpm test
pnpm sim -- --world --months 120 --seed 42
pnpm sim -- --world --months 120 --seed 42 --mode historical_2022
pnpm sim -- --world --months 120 --seed 42 --json world.json
```

El modo mundial acepta además `--player <ID>` para ceder un país al jugador, `--csv` y `--json`.
La tabla muestra PIB inicial y final, CAGR, inflación, desempleo, informalidad, deuda/PIB, bono a
10 años, tipo de cambio y aprobación de los 12 países jugables, más el resumen global y los eventos
disparados en modo histórico.

### 2.8. Evidencia de cierre de Fase 2 (2026-12-01)

- `pnpm typecheck`: correcto en engine y CLI, 0 errores.
- `pnpm test`: 405 tests pasados (382 engine + 23 CLI), más 1 `it.fails` documentado.
- `tests/worldCalibration.test.ts`: 15 tests deterministas que cubren `sandbox` e
  `historical_2022` durante 120 meses y un horizonte de 240 meses: CAGR mundial 1.5 %–3.5 %, comercio
  proporcional al PIB, tasa libre de riesgo 0.5 %–10 %, petróleo y bonos en rango, desarrollados sin
  hiperinflación ni deuda explosiva, `ARG` con inflación contenida y reservas positivas, emergentes
  diferenciados, `RDM` estable, tasa libre acotada a 240 meses, determinismo y finitud numérica.
- `tests/worldInvariants.test.ts` y `tests/worldContagion.test.ts` verifican invariantes de las 13
  entidades, conservación del comercio, contagio comercial y financiero, y los eventos de 2022.
- Corridas de referencia (120 meses, seed 42):

| Métrica | `sandbox` | `historical_2022` |
| --- | ---: | ---: |
| PIB mundial | 97 100.0 → 128 306.9 | 97 100.0 → 127 836.2 |
| CAGR mundial | 2.83 % | 2.79 % |
| Comercio mundial | 18 203.2 → 23 704.8 | 18 203.2 → 23 515.4 |
| Tasa libre de riesgo | 2.0 % | 2.0 % |

A 240 meses en `sandbox`, la tasa libre de riesgo termina en 2.1 % y no deriva: el lazo
tasa libre ↔ bono del emisor de reserva ya no tiene retroalimentación sin punto fijo.

### 2.9. Calibración global y límites conocidos

Se ajustaron dos constantes de IA y se corrigió el lazo fiscal entre la tasa libre de riesgo y el
bono del emisor de reserva (detalle y justificación en
[`docs/calibracion_fase2.md`](calibracion_fase2.md)):

| Constante | Antes | Después | Efecto |
| --- | ---: | ---: | --- |
| `global.defaultRiskFreeRate` | — | 0.015 | Ancla fija del bono del emisor de reserva; rompe la espiral tasa libre ↔ bono. |
| `fiscal.yieldSmoothing` | 0.25 | 0.25 | Se mantiene: la espiral se corrige en el ancla, no bajando la velocidad del bono. |
| `ai.taylorInflationWeight` | 1.5 | 0.5 | Evita que `ARG` suba la tasa por encima del 100 %, aprecie extremadamente y agote reservas. |
| `ai.neutralRealRate` | 0.02 | 0.005 | Permite recortes de tasa coherentes en economías de baja inflación como `JPN`. |

Resultados de referencia a 120 meses con seed 42:

| País | PIB inicial → final (`sandbox`) | CAGR | Inflación final | Deuda/PIB | Bono 10a |
| --- | --- | ---: | ---: | ---: | ---: |
| USA | 23 725.7 → 31 862.1 | 2.99 % | 4.9 % | 80.3 % | 2.00 % |
| JPN | 5 225.9 → 7 029.5 | 3.01 % | 2.6 % | 159.7 % | 2.42 % |
| DEU | 4 355.3 → 5 868.3 | 3.03 % | 4.3 % | 70.9 % | 2.43 % |
| ARG | 486.6 → 595.6 | 2.04 % | 28.7 % | 88.5 % | 4.93 % |
| RDM | 34 331.5 → 44 894.1 | 2.72 % | 5.91 % | 80.40 % | 2.60 % |

Limitaciones aceptadas para Fase 2 (no bloqueantes, diferidas a Fase 3/4):

- El canal directo aranceles → PIB sectorial no existe; `worldContagion.test.ts` lo documenta con
  `it.fails`. Los aranceles sí reducen exportaciones y balanza comercial.
- USA termina con reservas en cero por su déficit comercial estructural; solo `ARG` exige reservas
  positivas y las conserva.
- `RUS` no acumula deuda por superávit extractivo persistente; no hay oferta exógena de bonos.
- `ARG` mantiene aprobación cero tras una década de inflación cercana al 29 %.
- Persisten el vector único de `revenueWeights`, la tasa libre de riesgo única, los eventos
  limitados a 2022 y el comercio agregado sin composición sectorial.

### 2.10. Qué quedó implementado en Fase 3 (MVP v0.1)

La Fase 3 siguió el plan de ejecución en seis olas (0 a 5), todas cerradas:

0. Puente Engine/Data para la web: contratos compartidos y catálogo de países derivado de
   `RAW_COUNTRY_PROFILES`, sin duplicar datos ni IDs en React.
1. Andamiaje de `@victoria/web` (React + Vite + Tailwind), protocolo del Web Worker, cliente de
   simulación y store de juego.
2. Selección de país, layout ejecutivo (barra superior, tira de KPIs) y `CausalTooltip` para PIB,
   inflación y aprobación.
3. Paneles de gestión interna: economía (políticas y sectores), presupuesto (fiscal e
   infraestructura).
4. Comercio y mundo: socios bilaterales, ranking global, gráficas ECharts y feed de eventos.
5. Persistencia de guardado/carga, autoguardado, prueba de flujo completo de
   120 meses y auditoría final del MVP.

Puntos de entrada nuevos:

| Ruta | Contenido |
| --- | --- |
| `apps/web/src/worker/simulation.worker.ts` | Motor ejecutado fuera del hilo principal. |
| `apps/web/src/worker/simulationClient.ts` | Cliente tipado del worker (`initWorld`, `stepMonths`, políticas). |
| `apps/web/src/worker/simulationSession.ts` | Sesión de simulación y serialización para guardado. |
| `apps/web/src/worker/protocol.ts` | Mensajes request/response del worker. |
| `apps/web/src/store/useGameStore.ts` | Estado de UI, partida, avance, pausa y comparativas. |
| `apps/web/src/lib/countryCatalog.ts` | Catálogo validado con Zod a partir del manifiesto de datos. |
| `apps/web/src/lib/formatters.ts` | Formato único por unidad (dinero, %, pp, índices). |
| `apps/web/src/components/setup/CountrySelectScreen.tsx` | Selección de país y modo de partida. |
| `apps/web/src/components/layout/` | `DashboardShell`, `TopBar` y `KpiStrip` (6 KPIs). |
| `apps/web/src/components/overview/OverviewTab.tsx` | Avisos y resumen del país. |
| `apps/web/src/components/common/CausalTooltip.tsx` | Desglose causal de métricas rastreadas. |
| `apps/web/src/components/economy/` | `EconomyTab`, `PolicySliders`, `SectorBreakdown`. |
| `apps/web/src/components/budget/` | `BudgetTab`, `FiscalSummary`, `InfrastructurePanel`. |
| `apps/web/src/components/charts/` | `ChartsTab` y `EChartBox`. |
| `apps/web/src/components/trade/` | `TradeAndWorldTab`, `BilateralPartnersPanel`, `WorldRankingTable`. |
| `apps/web/src/components/news/WorldFeedPanel.tsx` | Eventos y noticias del mundo. |
| `apps/web/src/persistence/` | `saveSchema` y `storage` para guardado/carga. |
| `apps/web/src/hooks/` | `useSimulationClock` y `useAutosave`. |

### 2.11. Verificación de los criterios del MVP (§7 de `docs/objetivo_del_mvp.md`)

- **120 meses en los 12 países sin NaN ni colapso.** `packages/engine/tests/invariants.test.ts`
  recorre los 12 perfiles jugables durante 120 ticks y comprueba finitud, PIB y población
  positivos, deuda/reservas no negativas, participaciones sectoriales que suman 1, índices en rango
  y determinismo con la misma semilla. `apps/web/tests/gameFlow.integration.test.tsx` simula 120
  meses desde la UI (`COL`, sandbox) y verifica estado finito, 121 puntos de historial y tiempo
  acotado.
- **Países opuestos con estrategias distintas.** `packages/engine/tests/calibration.test.ts`
  verifica arquetipos: USA/DEU con crecimiento e inflación moderados, COL con informalidad alta y
  cuello de infraestructura, ARG con inflación alta y deuda creciente; un plan de estabilización
  argentino mejora inflación, deuda, bono y tipo de cambio conservando reservas. En la web,
  `DashboardShell.test.tsx` comprueba que COL muestra avisos de infraestructura y aprobación y ARG
  el aviso de inflación, sin fórmulas en React.
- **Rastrear por qué cambió PIB, inflación y aprobación.** `KpiStrip` muestra los seis KPIs y
  `CausalTooltip` presenta los drivers del último mes con delta total y formato por unidad.
  `DashboardShell.test.tsx` avanza un mes y abre el desglose causal de PIB, inflación y aprobación,
  verificando drivers reales y valores; `CausalTooltip.test.tsx` cubre orden, formato, pin y cierre
  con Escape.
- **País #13 solo con datos.** El manifiesto `packages/data/src/index.ts` reúne los 13 JSON;
  `countryCatalog.ts` deriva perfiles jugables, regiones y búsquedas del manifiesto. Añadir un país
  requiere un JSON en `packages/data/countries/` y su import/entrada en el manifiesto, sin cambios
  en React ni en el motor. El único ID citado en la UI es `RDM`, entidad estructural no jugable.

### 2.12. Comandos verificados de Fase 3

```bash
pnpm typecheck
pnpm test
pnpm --filter @victoria/web build
pnpm dev  # dashboard en http://localhost:5173
```

### 2.13. Evidencia de cierre de Fase 3 (2026-12-02)

- `pnpm typecheck`: correcto en engine, CLI y web, 0 errores.
- `pnpm test`: **578 tests pasados** (398 engine + 23 CLI + 157 web), más 1 `it.fails`
  documentado en el motor.
- `pnpm --filter @victoria/web build`: build de producción correcto (Vite), con advertencia no
  bloqueante de tamaño de chunk.
- El dashboard arranca con `pnpm dev`, permite elegir cualquiera de los 12 países, avanzar 120
  meses, consultar KPIs y su causalidad, gestionar políticas, ver gráficas/comercio y guardar o
  recargar la partida.
- Limitaciones heredadas de Fases 1 y 2 que siguen abiertas y no bloquean el MVP: vector fiscal
  único, tasa libre de riesgo única, eventos solo de 2022, comercio sin composición sectorial,
  canal directo aranceles → PIB sectorial ausente (`it.fails`), reservas de USA en cero y aprobación
  de ARG en cero.

### 2.14. Fase 3.5 — v0.2 Jugable (2026-12-07)

La Fase 3.5 convirtió el MVP v0.1 en una partida semanal con más decisiones, riesgos y
consecuencias visibles. Se ejecutaron las seis olas del plan `plan_de_ejecucion_fase_3_5.md`:

0. **Ritmo semanal y dificultad:** calendario de 48 ticks por año (480 ticks = 10 años), tasas y
   flujos reescalados, `week` 1–4, presets `easy`/`standard`/`hard`, CLI con `--weeks` y
   `--difficulty`, y recalibración a 480 ticks.
1. **Seguridad y *Journal*:** índice de seguridad, modificadores estructurales, objetivos con
   condiciones y progreso semanal, y recompensas/retirada de modificadores.
2. **Crisis y derrota:** alertas de deuda, reservas, hiperinflación y conflicto social; estados
   `playing`, `defeat` y `milestone_reached`.
3. **Eventos y *Buzón*:** catálogo histórico 2022–2026, eventos dinámicos con opciones y
   *trade-offs*, mensajes de ministerios/crisis/exterior/diario y alertas de contagio.
4. **UX:** iconografía, reloj semanal, presupuesto visible en la tira de KPIs, sliders con entrada
   numérica exacta, *tooltips*, onboarding, glosario y selector de dificultad.
5. **Cierre:** pestaña *Buzón*, modal de derrota/hito, pestaña *Journal* con seguridad y
   modificadores, guardado `SaveGameSchema v0.2.0`, tests de integración y documentación.

Puntos de entrada nuevos o ampliados:

| Ruta | Contenido |
| --- | --- |
| `packages/engine/src/schema/{journal,crises,inbox}.ts` | Seguridad, modificadores, *Journal*, crisis y mensajes. |
| `packages/engine/src/systems/{security,journal,crises,interactiveEvents,inbox}.ts` | Sistemas semanales de la Fase 3.5. |
| `packages/data/dynamic_events.json` | Eventos dinámicos con condiciones y opciones. |
| `apps/web/src/components/inbox/InboxTab.tsx` | Buzón de dos columnas y resolución de eventos. |
| `apps/web/src/components/journal/JournalTab.tsx` | Modificadores, objetivos y panel de seguridad. |
| `apps/web/src/components/modals/GameOverModal.tsx` | Derrota y hito de 10 años. |
| `apps/web/src/persistence/saveSchema.ts` | Guardado `v0.2.0` con todos los campos nuevos. |
| `apps/web/tests/{saveLoad,gameFlow.integration}.test.*` | Persistencia y flujo completo semanal. |
| `docs/calibracion_fase3_5.md` | Resultados reales de calibración a 480 ticks. |

**Evidencia de cierre:**

- `pnpm typecheck`: correcto en engine, CLI y web, 0 errores.
- `pnpm test`: **801 tests pasados** (541 engine + 27 CLI + 233 web), más 1 `it.fails`
  documentado. La Fase 3.5 añadió 223 tests respecto de los 578 del MVP v0.1.
- `pnpm --filter @victoria/web build`: build de producción correcto (Vite), con advertencia no
  bloqueante de tamaño de chunk.
- El guardado `v0.2.0` valida `week`, `difficulty`, `security`, `structuralModifiers`,
  `journalEntries`, `crises`, `pendingEvents`, `inbox` y `gameStatus`; los archivos `v0.1.0` se
  rechazan con un mensaje claro en español.
- Tests de integración: dificultad, entrada numérica exacta, avance semanal, evento resuelto desde
  el *Buzón*, *Journal* con seguridad y modificadores, y guardado/recarga determinista.
- Resultados de calibración (seed 42, 480 ticks): PIB mundial 97 100.0 → 124 442.9 MM USD
  (2.5 % anual), comercio 18 203.2 → 22 615.9, tasa libre 2.0 % y suma de balanzas 0.00. El detalle
  y las limitaciones están en `docs/calibracion_fase3_5.md`.

Con esto queda cerrada formalmente la **Fase 3.5 (v0.2 Jugable)**.

### 2.15. Fase 3.6 — v0.2.2 (Pulido, Persistencia, Balance y Onboarding) (2026-12-11)

La Fase 3.6 pulió el juego sin añadir sistemas económicos nuevos: hizo escalable la persistencia,
conectó los eventos históricos hasta 2026, recalibró la derrota y el balance de seguridad y
dificultad, y añadió previsión de políticas, cadenas de eventos y guía contextual. Se ejecutaron
las cuatro olas del plan `plan_de_ejecuci_n_fase_3_6_v0_2_2.md`:

1. **Ola 1 — Persistencia y fixes críticos:** adaptador `SaveStorageAdapter` con implementación
   IndexedDB (`victoria_saves_db`), migración desde *localStorage*, payload `v0.3.0` compacto
   (<350 KB en la semana 120), migrador de lectura `0.2.0 → 0.3.0`, guardado de 3 espacios con
   sobrescritura, exportación/importación `.json`, botón **Eliminar** con confirmación y
   autoguardado; catálogo histórico 2022–2026 conectado, derrota en ≤20 semanas con ventana de
   crisis de 16 semanas y persistencia de 3, crisis de deuda por `debtToGdpRatio ≥ 1.50` con
   rendimiento `≥ 10 %` o déficit `≥ 8 %`, y `CrisisBanner` rojo con cuenta regresiva siempre
   visible bajo los KPIs.
2. **Ola 2 — Balance y previsión:** curva de rendimientos decrecientes y objetivo de equilibrio en
   seguridad (pacificación de `COL` completable), dificultad diferenciada aplicada al jugador
   (`easy`/`standard`/`hard`) con tooltip explicativo en la barra superior, y previsión *What-If*
   en vivo (`previewPolicyImpact` en el motor y `<PolicyPreviewCard>` en Economía, Presupuesto y
   Comercio). La previsión evalúa las políticas en borrador, incluidas `resourcePolicies`, y no
   ejecuta decisiones futuras de ministros IA delegados.
3. **Ola 3 — Cadenas de eventos:** cuatro cadenas ramificadas con pasos diferidos, flags y
   modificadores estructurales, y su seguimiento visual en el *Buzón*.
4. **Ola 4 — Onboarding y cierre:** `SpotlightTour` por pestaña, **Partida Tutorial** guiada de
   cinco misiones para `COL` en dificultad fácil, tests de integración extremo a extremo de los
   flujos anteriores, revisión de documentación y compuertas completas del monorepo.

Puntos de entrada nuevos o ampliados:

| Ruta | Contenido |
| --- | --- |
| `apps/web/src/persistence/{storageAdapter,indexedDbAdapter}.ts` | Contrato de persistencia, IndexedDB, migración y autoguardado. |
| `apps/web/src/persistence/saveSchema.ts` | Guardado `v0.3.0` y migrador `0.2.0 → 0.3.0`. |
| `apps/web/src/components/modals/SaveLoadModal.tsx` | Guardar, sobrescribir, cargar, eliminar e importar/exportar. |
| `packages/data/events_2022_2026.json` | Eventos históricos 2022–2026 conectados al calendario. |
| `packages/engine/src/systems/{crises,interactiveEvents,security}.ts` | Ventana de derrota, cadenas ramificadas, flags y balance de seguridad. |
| `packages/engine/src/core/previewPolicy.ts` | Previsión pura de impacto de políticas (*What-If*). |
| `apps/web/src/components/common/PolicyPreviewCard.tsx` | Tarjeta de previsión en vivo en las pestañas de políticas. |
| `apps/web/src/components/onboarding/{SpotlightTour,TutorialMissionBanner}.tsx` | Micro-recorridos por pestaña y misiones del tutorial. |
| `apps/web/src/lib/{tourSteps,tutorialScenario}.ts` | Pasos del *Spotlight* y escenario fijo de la *Partida Tutorial*. |
| `apps/web/tests/gameFlow.integration.test.tsx` | Integración de previsión, crisis, cadenas, IndexedDB y tutorial. |

**Evidencia de cierre:**

- `pnpm typecheck`: correcto en engine, CLI y web, 0 errores.
- `pnpm test`: **908 tests pasados** (585 engine + 27 CLI + 296 web), más 1 `it.fails`
  documentado (586 ejecutados en el motor). La Fase 3.6 añadió 107 tests respecto de los 801 de la
  Fase 3.5.
- `pnpm --filter @victoria/web build`: build de producción correcto (Vite), con la advertencia no
  bloqueante de tamaño de chunk.
- Guardado `v0.3.0`: valida un payload compacto (<350 KB en la semana 120), acepta la lectura de
  `v0.2.0` mediante migrador y persiste en IndexedDB con sobrescritura y eliminación confirmada.
- Eventos: el calendario histórico 2022–2026 dispara en modo histórico y las cuatro cadenas
  (`tax_reform`, pacificación, FMI/moneda e innovación) encolan pasos con retardo, aplican flags y
  otorgan modificadores estructurales.
- Tests de integración nuevos: previsión en vivo sin avanzar ticks, banner de crisis al cambiar de
  pestaña, cadena tributaria completa (pasos 1→3 con modificador), guardado/sobrescritura/eliminación
  en IndexedDB y arranque de la *Partida Tutorial* con misiones y *Spotlight* sin conflictos.

Con esto queda cerrada formalmente la **Fase 3.6 (v0.2.2)**.

### 2.16. Fase 4 — v0.3 (Profundidad socioeconómica y política) (2026-12-14)

La Fase 4 siguió el plan de `docs/plans/plan_de_ejecucion_fase_4_v0_3.md` en seis olas, todas cerradas:

0. **Contratos, esquemas Zod y datos v0.3:** esquemas para recursos, reformas/Congreso y Gabinete; catálogos *data-driven* (8 recursos, 6 categorías de reformas con 3 leyes cada una, 15 ministros) y extensión de los 13 perfiles de país; migrador de persistencia `0.3.0 → 0.4.0` (lectura compatible desde `0.2.0` y `0.3.0`).
1. **Motor de recursos y comercio por bien:** `stepResources` con capacidad, producción, demanda, insumos encadenados y estímulos indirectos (subsidios, aranceles, regulación, clima de inversión e infraestructura); comercio bilateral por recurso, precios globales de los 8 recursos y cierre del canal aranceles → PIB.
2. **Sistema político:** `stepLegislation` con tramitación en dos cámaras, concesiones, sobornos con riesgo de escándalo y ciclos electorales; leyes macro con efectos sobre crecimiento, estabilidad, recaudación, clima de inversión e inflación.
3. **Gabinete de ministros IA:** `stepCabinet` con 5 ministros (monetario, fiscal, comercio/industria, infraestructura/social y seguridad/defensa), delegación por cartera, mandatos, competencia/integridad e integración en `stepWorld` y el Web Worker. La previsión *What-If* (`previewPolicyImpact`) evalúa las políticas en borrador, incluidas `resourcePolicies`, y no ejecuta decisiones futuras de ministros IA delegados.
4. **Interfaz web v0.3:** pestañas de Recursos y estímulos indirectos, Congreso y reformas macro, y Gabinete de ministros IA; persistencia `v0.4.0` con migración desde `0.2.0`/`0.3.0`.
5. **Calibración global v0.3, invariantes y cierre:** invariantes y pruebas de integración a 480 semanas; calibración global sobre 12 países + `RDM` en modo `sandbox` e `historical_2022` con semilla fija `calibracion-fase4`.

**Evidencia de cierre:**

- `pnpm typecheck`: correcto en engine, CLI y web, 0 errores.
- `pnpm test`: **1024 tests pasados** (680 engine en 44 archivos + 27 CLI en 1 archivo + 317 web en 27 archivos), sin `it.fails` vigentes.
- `pnpm --filter @victoria/web build`: build de producción correcto (Vite, 971 módulos), con advertencias no bloqueantes preexistentes (comentarios `PURE` de Zod y tamaño de chunk).
- Calibración de Tarea 5.2: los precios de los 8 recursos evolucionan de forma diferenciada y estrictamente dentro de `(40, 250)` a 480 semanas en ambos modos; se ajustaron `resources.production.shortagePenaltyStrength` (`1 → 0.2`), `cabinet.trade.maxResourceSubsidy` (`0.02 → 0.005`) y `cabinet.security.maxBudgetTotalShare` (`0.85 → 0.3`). Se añadió una prueba determinista de bandas de precios en `packages/engine/tests/worldCalibration.test.ts`.
- Escenarios de estrés documentados (subsidios productivos, reformas/elecciones y delegación del Gabinete IA) y limitaciones conocidas en [`docs/calibracion_fase4.md`](calibracion_fase4.md).

Con esto queda cerrada formalmente la **Fase 4 (v0.3)**.

## 3. Bitácora

### 2026-11-29 --- Fase 1 completada (motor headless + CLI)

-   Se implementaron las cinco olas del plan de Fase 1 y se cerró el entregable: simulación de un país durante 10 años con tabla anual, CSV y JSON.
-   El motor expone `createInitialState`, `step`, `runSimulation` y `createRng`; los coeficientes viven en `ENGINE_CONFIG` y los contratos de datos se validan con Zod contra los JSON reales de `packages/data`.
-   La rama `fase-1` contiene cinco commits (uno por ola) sobre `1973c8b`; al cierre está 6 commits por delante de `origin/main` y **todavía no se ha fusionado**. Antes de dar la fase por publicada, falta el merge y actualizar el README, que aún describe el motor como pendiente.
-   Verificado: `pnpm typecheck` sin errores, 204 tests pasados, CLI ejecutado con Colombia.

### 2026-11-29 --- Calibración inicial y decisiones abiertas

-   Se calibró con 120 meses y seed 42 sobre USA, DEU, COL y ARG; los cambios de constantes y los resultados están en `docs/calibracion_fase1.md`.
-   Decisión: no calibrar coeficientes por país en Fase 1. Se documenta la limitación de `revenueWeights` y se traslada la calibración global a Fase 2, cuando exista el mundo interconectado.
-   Supuesto provisional: los desvíos de USA (deuda y tipo de cambio) y del plan de ARG (reservas y tipo de cambio) se aceptan como comportamiento del modelo actual, no como errores bloqueantes.

### 2026-11-29 --- Verificación de cierre

-   `pnpm typecheck`: correcto (engine + cli).
-   `pnpm test`: 204 tests pasados (196 engine + 8 cli), incluidos invariantes sobre 12 países, estrés, causalidad y calibración.
-   `pnpm sim -- --country COL --months 120`: tabla anual correcta de 2022 a 2032 con drivers explicados.
-   Pendiente no bloqueante: fusionar `fase-1` a `main`, actualizar el README y decidir si se eliminan las ramas de trabajo `f1-ola-4`, `f1-ola-5` y `t3/*`.

### 2026-12-01 --- Calibración global de Fase 2 (12 países + RDM)

-   Se ejecutaron ambos modos del CLI mundial durante 120 meses con seed 42. Se ajustaron
    `ai.taylorInflationWeight` 1.5 → 0.5 y `ai.neutralRealRate` 0.02 → 0.005, y se añadió
    `global.defaultRiskFreeRate = 0.015` como ancla fija del emisor de reserva; `fiscal.yieldSmoothing`
    se mantuvo en 0.25. El detalle y las tablas están en `docs/calibracion_fase2.md`.
-   Antes de calibrar, la tasa libre de riesgo terminaba en 37 %–43 % y los índices cambiarios de casi
    todos los países superaban 190 por una espiral entre la tasa libre y los bonos. Bajar
    `fiscal.yieldSmoothing` a 0.06 solo frenaba la deriva; el problema era usar la tasa global como
    base del bono del propio emisor de reserva. Con el ancla fija, la tasa libre queda en 2.0 % en ambos modos y en 2.1 % a 240
    meses, el PIB mundial crece 2.83 % y 2.79 % anual, y el comercio acompaña al PIB sin explotar ni
    caer a cero.
-   Verificado: los cinco desarrollados no entran en hiperinflación ni superan 300 % de deuda/PIB;
    `ARG` baja la inflación de 48.4 % a ~28.8 %, conserva reservas positivas y no colapsa el tipo de
    cambio; los seis emergentes restantes muestran CAGR diferenciados entre 2.3 % y 2.8 %; el `RDM`
    crece 2.72 % (`sandbox`) y 2.72 % (`historical_2022`).
-   Limitaciones registradas para Fase 3/4: canal directo aranceles → PIB sectorial ausente (ya
    documentado con `it.fails` en `worldContagion.test.ts`), reservas de USA en cero, deuda de `RUS`
    en cero, aprobación de `ARG` en cero, vector fiscal único, tasa libre única, eventos solo de 2022
    y comercio sin composición sectorial.

### 2026-12-01 --- Cierre verificado de Fase 2

-   `pnpm typecheck`: correcto en engine y CLI, 0 errores.
-   `pnpm test`: 397 tests pasados (374 engine + 23 CLI), incluidos `worldCalibration`,
    `worldInvariants`, `worldContagion`, `stepWorld` y los 15 tests de calibración global
    (incluida la estabilidad de la tasa libre a 240 meses).
-   `pnpm sim -- --world --months 120 --seed 42` y la variante `--mode historical_2022`: ambas
    terminan sin errores, con tabla de 12 países, resumen global coherente y los ocho eventos
    históricos de 2022 disparados en el modo histórico. La corrida de 240 meses también cierra con
    la tasa libre en 2.1 %.
-   La Fase 2 queda formalmente cerrada. Pendiente no bloqueante heredado: fusionar la rama de
    trabajo a `main`, actualizar el README y limpiar ramas `f1-*`/`t3/*`.

### 2026-12-02 --- Fase 3 completada y MVP v0.1 lanzado internamente

-   Se cerraron las seis olas de Fase 3 y el dashboard jugable quedó operativo: `@victoria/web`
    ejecuta el motor en un Web Worker, permite elegir los 12 países, avanzar 120 meses, revisar
    KPIs con desglose causal, gestionar economía/presupuesto/infraestructura, consultar
    comercio/ranking/gráficas y guardar o recargar partidas.
-   Se auditó `docs/objetivo_del_mvp.md` §7 contra el código y los tests. Los cuatro criterios
    quedan verificados: 120 meses sin NaN ni colapso en los 12 países, arquetipos opuestos con
    avisos distintos y calibración específica, trazabilidad causal de PIB/inflación/aprobación y
    alta de un país #13 limitada a datos + manifiesto.
-   Conteo actualizado: **578 tests pasados** (398 engine + 23 CLI + 157 web) y 1 `it.fails`
    documentado. Respecto de los 382 tests reales del motor al cierre de Fase 2, la Fase 3 añadió 16
    tests al motor (Ola 0: 6 en `rng.test.ts`, 4 en `dataValidation.test.ts`, 1 en `step.test.ts` y
    1 en `stepWorld.test.ts`; Ola 3: 4 en `infrastructureAndInvestment.test.ts`), hasta 398
    `passed`. La corrección del conteo de Fase 2 (382 engine, no 374) se documenta aquí sin
    reescribir la entrada histórica de la bitácora.
-   Compuertas en verde: `pnpm typecheck`, `pnpm test` y `pnpm --filter @victoria/web build`.
-   El README se actualizó con el estado del MVP, `pnpm dev`, el build web y una guía breve del
    dashboard. El **MVP v0.1 queda lanzado internamente**; la Fase 3 se cierra formalmente.
-   Pendiente no bloqueante para fases posteriores: las limitaciones de calibración heredadas
    (vector fiscal y tasa libre únicos, eventos solo de 2022, comercio agregado, reservas de USA y
    aprobación de ARG) y la limpieza de ramas de trabajo.

### 2026-12-07 --- Fase 3.5 completada y v0.2 Jugable

-   Se cerraron las seis olas de Fase 3.5: simulación semanal de 48 ticks/año, dificultad,
    seguridad y modificadores estructurales, *Journal* de objetivos, crisis/derrota, eventos
    interactivos, *Buzón*, mejoras de precisión/onboarding y persistencia `v0.2.0`.
-   El guardado `SaveGameSchema v0.2.0` valida semana, dificultad, seguridad, modificadores,
    *Journal*, crisis, eventos pendientes, buzón y estado de partida. Los guardados `v0.1.0` se
    rechazan con un mensaje claro; serialización y recarga son deterministas.
-   Tests de integración nuevos: selección de dificultad, entrada numérica exacta, avance semanal,
    resolución de un evento desde el *Buzón*, visualización del *Journal* con seguridad y
    modificadores, y guardado/recarga determinista.
-   Calibración de referencia a 480 ticks (seed 42): PIB mundial 97 100.0 → 124 442.9 MM USD
    (2.5 % anual), comercio 18 203.2 → 22 615.9, tasa libre 2.0 % y suma de balanzas 0.00. El
    detalle, la comparativa por país y las limitaciones están en `docs/calibracion_fase3_5.md`.
-   Conteo actualizado: **801 tests pasados** (541 engine + 27 CLI + 233 web) y 1 `it.fails`
    documentado; la Fase 3.5 añadió 223 tests respecto del MVP v0.1.
-   Compuertas en verde: `pnpm typecheck`, `pnpm test` y `pnpm --filter @victoria/web build`.
    La **Fase 3.5 (v0.2 Jugable)** queda cerrada formalmente.

### 2026-12-11 --- Fase 3.6 completada y v0.2.2

-   Se cerró la Fase 3.6 (pulido, persistencia, balance y onboarding) con sus cuatro olas: (1)
    persistencia escalable en IndexedDB con payload `v0.3.0` compacto (<350 KB en la semana 120) y
    migrador de lectura `0.2.0 → 0.3.0`, junto con los eventos históricos 2022–2026, la derrota en
    ≤20 semanas con ventana de crisis y `CrisisBanner` con cuenta regresiva; (2) rebalanceo de
    seguridad (pacificación de `COL` completable), dificultad diferenciada aplicada al jugador y
    previsión *What-If* en vivo; (3) cuatro cadenas de eventos ramificadas con seguimiento en el
    *Buzón*; y (4) `SpotlightTour` por pestaña, **Partida Tutorial** de cinco misiones y cierre de
    documentación e integración.
-   El guardado `v0.3.0` mantiene sobrescritura y eliminación con confirmación en el modal,
    exportación/importación `.json`, autoguardado y compatibilidad de lectura con `v0.2.0`.
-   Los tests de integración de extremo a extremo cubren los cinco flujos nuevos: previsión de
    sliders sin avanzar ticks, banner de crisis persistente al cambiar de pestaña, cadena
    tributaria completa (pasos 1→3 con `tax_formalization_boost`), guardado/sobrescritura/eliminación
    verificado contra `defaultSaveAdapter` y arranque de la *Partida Tutorial* (`COL`, `easy`, seed
    `tutorial-2022`) con misiones y *Spotlight* sin conflictos.
-   Conteo actualizado: **908 tests pasados** (585 engine + 27 CLI + 296 web), más 1 `it.fails`
    documentado (586 ejecutados en el motor). La Fase 3.6 añadió 107 tests respecto de los 801 de la
    Fase 3.5.
-   Compuertas en verde: `pnpm typecheck`, `pnpm test` y `pnpm --filter @victoria/web build`.
    La **Fase 3.6 (v0.2.2)** queda cerrada formalmente.

### 2026-12-14 --- Fase 4 completada (v0.3)

-   Se cerraron las seis olas de la Fase 4: contratos/datos v0.3 y migrador de guardado `0.3.0 → 0.4.0`; motor de 8 recursos con control indirecto y comercio por bien; sistema político con Congreso de reformas macro, concesiones, sobornos y elecciones; Gabinete de 5 ministros IA delegables; pestañas web de Recursos, Congreso y Gabinete; e invariantes/pruebas de integración a 480 semanas.
-   Guardado `v0.4.0` en IndexedDB con migración de lectura desde `0.2.0` y `0.3.0`, manteniendo exportación/importación `.json` y autoguardado.
-   Tarea 5.2 (calibración global y documentación): simulaciones de 480 semanas sobre 12 países + `RDM` en `sandbox` e `historical_2022` con semilla `calibracion-fase4`; se verificaron trayectorias macro, precios de los 8 recursos, subsidios productivos, reformas/elecciones y delegación del Gabinete IA. Ajustes finales: `resources.production.shortagePenaltyStrength` `1 → 0.2`, `cabinet.trade.maxResourceSubsidy` `0.02 → 0.005` y `cabinet.security.maxBudgetTotalShare` `0.85 → 0.3`; nueva prueba de bandas de precios en `worldCalibration.test.ts`; resultados y limitaciones en `docs/calibracion_fase4.md`.
-   Conteo actualizado: **1024 tests pasados** (680 engine en 44 archivos + 27 CLI + 317 web en 27 archivos), sin `it.fails` vigentes. La Fase 4 añadió 116 tests respecto de los 908 de la Fase 3.6.
-   Compuertas en verde: `pnpm typecheck` (0 errores), `pnpm test` y `pnpm --filter @victoria/web build` (Vite, 971 módulos).
-   La **Fase 4 (v0.3)** queda cerrada formalmente.

### 2026-12-26 --- Inicio de Capa 1 (NeoWorld Core Graybox): rama `neoworld-capa-1` / Ola 0

-   Se inicia la refactorización controlada de Capa 1 sobre la rama `neoworld-capa-1` (trabajo en curso en `c1-ola-0`), manteniendo la línea base del prototipo 2022 congelada en `main`.
-   Tarea 0.1: se alinearon las skills `victoria-worker` y `victoria-reviewer` para priorizar `docs/plans/neoworld_gdd.md` y `docs/plans/diseno_capa_1_neoworld.md` como fuentes de verdad, con las reglas explícitas de cero *sliders* continuos en economía y agregación coherente Ciudad → País.
-   Pendiente de la Ola 0: esquemas Zod v2, dataset del año 2000 y migración de guardado a `v2.0.0`.

### 2026-12-26 --- Cierre de Olas 0–5 de NeoWorld Capa 1 (Core Graybox) y Playtest Gate pendiente

-   Se cerraron las cinco olas de NeoWorld Capa 1 sobre `neoworld-capa-1`: Ola 0 (esquemas v2, dataset Año 2000 y rama), Ola 1 (regiones/ciudades `Tier 1..5` y megaproyectos), Ola 2 (políticas discretas sin *sliders* continuos en economía), Ola 3 (reformas macro, política v2 y gabinete v2), Ola 4 (narrativa Año 2000, `stepWorld` v2, horizonte 2000–2200 con `end_of_era_2200` y CLI/worker) y Ola 5 (invariantes, calibración de largo horizonte y protocolo de playtest).
-   Tarea 5.4: se añadió `packages/engine/tests/neoworldCalibration.test.ts` con simulación de 20 años (960 ticks, seed 42), pacificación de `COL` con `territorial_control_center` + `securityJustice` y prueba de resistencia de 200 años (9 600 ticks, 2000–2200) verificando finitud, conservación comercial, deuda/inflación acotadas e invariantes de elecciones/regiones. Se corrigió la deriva secular de inflación pasando el *pass-through* del petróleo en modo mundial a variación relativa (`inflation.ts` + `stepWorld.ts`, sin romper tests previos).
-   Resultados reales (seed 42): a 960 semanas el PIB mundial pasa de 32 822.7 a 74 928.2 MM USD (CAGR 4.2 %), comercio 4 933.2 → 10 529.0, balanza neta global 0.00; a 9 600 ticks cierra en 2200 con `gameStatus.cause = end_of_era_2200`, 0 `NaN`/`Infinity`, conservación comercial `< 1e-6` y `Σ populationWeight = Σ seatShare = 1.0` en los 12 países jugables. Divergencia conocida documentada: `COL`/`RUS` controlados por IA quedan en crisis crónica con deuda/PIB divergente sin `NaN` (deuda de diseño para Capa 2).
-   Documentación: `docs/calibracion_neoworld_capa1.md` incluye tablas reales de 20 y 200 años, resumen de pacificación de `COL` y el Protocolo/Checklist de Playtest Graybox (Estado de Flujo de Tynan Sylvester) con criterios Go/No-Go. `README.md` se actualizó a NeoWorld Capa 1.
-   Estado: **Capa 1 (Core Graybox) completada y lista para el Playtest Gate**. El gate hacia Capa 2 queda pendiente de ejecutar la sesión de playtest humana con el checklist y registrar Go/No-Go; no se abre Capa 2 hasta entonces.

### 2026-12-30 --- Inicio de Capa 2 (Escritorio Tauri, Mapa WebGL, HUD de Juego, Geopolítica y Ciencia): rama `neoworld-capa-2` / Ola 0

-   Se inicia **Capa 2** sobre la rama `neoworld-capa-2` (trabajo en curso en `c2-ola-0`), tomando como línea base el cierre de Capa 1.
-   Tarea 0.1: se auditaron y completaron las skills `victoria-worker` y `victoria-reviewer` con las reglas de Capa 2 (indicadores solo cualitativos en eventos inciertos, HUD perimetral con `@container`, cero fórmulas en UI y compatibilidad Tauri/Web). El plan activo es `docs/plans/plan_de_ejecucion_capa_2.md`; la referencia a `docs/diseno_capa_2_neoworld.md` se resuelve al plan y al GDD mientras el archivo de diseño no exista en el repositorio.
-   Baseline verificado antes de modificar código: `pnpm typecheck` 0 errores; `pnpm test` 1192 tests pasados (916 engine + 27 CLI + 249 web).
-   Pendiente de la Ola 0: muestreo ponderado y *outcomes* probabilísticos sin spoiler con +35 eventos, válvula de recuperación IA en crisis y empaquetado Tauri v2 con `FileSystemSaveAdapter`.

### 2026-12-30 --- Cierre de Ola 0 de Capa 2 (`c2-ola-0` fusionada en `neoworld-capa-2`)

-   **Tareas completadas:**
    -   **0.1:** skills `victoria-worker` y `victoria-reviewer` auditadas y alineadas con reglas de Capa 2; baseline verificado.
    -   **0.2:** muestreo ponderado con penalización temporal en `stepInteractiveEvents`, soporte de `outcomes` probabilísticos + `riskLabel` cualitativo sin spoilers + `modifierSource` (`ministerCompetence` / `regionalOrder`), registro narrativo en el Buzón y catálogo ampliado a 86 eventos (+40 nuevos con cooldowns `48–96` semanas y 5 cadenas sin ciclos ni huérfanos).
    -   **0.3:** Plan de Estabilización IA 100 % *data-driven* en `ai.ts` y reestructuración de deuda soberana en `crises.ts` con constantes centralizadas en `ENGINE_CONFIG`; en la calibración de 20 años (seed 42) ningún país IA se contrae más de `-1.5 %` CAGR y en 200 años ninguno colapsa a `0` de PIB.
    -   **0.4:** empaquetado nativo Tauri v2 (`apps/web/src-tauri/`), comandos Rust con validación estricta de nombres y escritura atómica (`.tmp` + `sync_all` + `rename` en `appDataDir/saves`), `FileSystemSaveAdapter` con `index.json` + gzip y detección automática `__TAURI_INTERNALS__` con fallback a `IndexedDbSaveAdapter`.
-   **Auditoría (`victoria-reviewer`):** `APPROVE` (0 bloqueadores).
-   **Evidencia verificada:** `pnpm typecheck` (0 errores), `pnpm test` (**1219 tests pasados**: 933 engine en 55 archivos + 27 CLI + 259 web en 21 archivos), `pnpm --filter @victoria/web build` (PASS) y `cargo check --manifest-path apps/web/src-tauri/Cargo.toml` (PASS).

### 2026-12-30 --- Cierre de Ola 1 de Capa 2 (`c2-ola-1` fusionada en `neoworld-capa-2`)

-   **Tareas completadas:**
    -   **1.1:** separación formal de proyectos regionales (`kind: "regional_project"` en los 8 proyectos de `megaprojects.json`) y catálogo `packages/data/unique_megaprojects.json` con **28 Megaproyectos Únicos** en los 12 países jugables (incluyendo `col_tunel_la_linea`, `col_superpuerto_cartagena` y `col_datacenters_orinoquia`), validados contra los perfiles reales y leyes en `dataValidation.test.ts`.
    -   **1.2:** `canStartUniqueMegaproject` / `startUniqueMegaproject` con unicidad global (`max = 1`), validación de país/región/tecnología/ley/capacidad, sincronización automática con el **Journal** (`journalEntryId`), prestigio acumulado al inaugurar y función pura `computeProjectBudgetSummary` compartiendo `computeMegaprojectWeeklyCosts` con `stepMegaprojects` y `stepFiscal`.
-   **Auditoría (`victoria-reviewer`):** `REQUEST_CHANGES` → corregido en `85f4654` (resolución de Obras Únicas en `regions.ts` para preservar efectos permanentes en `aggregateRegionsToCountry`/`stepRegions`, cálculo no circular de `baseAnnualFiscalBalanceBillions` desde `stepFiscal` y nombres legibles en el Buzón) → **`APPROVE`**.
-   **Evidencia verificada:** `pnpm typecheck` (0 errores), `pnpm test` (**1232 tests pasados**: 946 engine en 55 archivos + 27 CLI + 259 web en 21 archivos) y `pnpm --filter @victoria/web build` (PASS).

### 2026-12-30 --- Cierre de Ola 2 de Capa 2 (`c2-ola-2` fusionada en `neoworld-capa-2`)

-   **Tareas completadas:**
    -   **2.1:** esquemas Zod estrictos en `packages/engine/src/schema/technology.ts` (3 ramas `economy_industry`/`society_state`/`cyber_defense`, nodos `milestone`/`emergent`, `drawWeights`, desbloqueos concretos y validación DAG por DFS) y catálogo `packages/data/tech_eras_1_2.json` con **35 tecnologías** (4 hitos Era I + 4 hitos Era II + 27 emergentes), 0 tecnologías pasivas puras y cobertura bidireccional 100 % de los 11 `requiredTechId` de `unique_megaprojects.json`.
    -   **2.2:** motor de investigación híbrida `packages/engine/src/systems/technology.ts` con generación causal semanal de ciencia (`TrackedMetric` en `ENGINE_CONFIG.technology`), sorteo ponderado determinista de 3 opciones por rama, avance paralelo, consumo de bonos de espionaje, elección automática de IA, ascenso automático Era I → Era II al completar ≥ 3 hitos de Era I y pruebas de desbloqueo de `col_datacenters_orinoquia`.
-   **Auditoría (`victoria-reviewer`):** `REQUEST_CHANGES` → corregido en `468e139` (refresco determinista de ofertas en ramas libres con oferta vacía/parcial tras desbloquear prerrequisitos *cross-branch*, con test de regresión) → **`APPROVE`**.
-   **Evidencia verificada:** `pnpm typecheck` (0 errores), `pnpm test` (**1254 tests pasados**: 968 engine en 57 archivos + 27 CLI + 259 web en 21 archivos) y `pnpm --filter @victoria/web build` (PASS).

### 2026-12-30 --- Cierre de Ola 3 de Capa 2 (`c2-ola-3` fusionada en `neoworld-capa-2`)

-   **Tareas completadas:**
    -   **3.1:** catálogo *data-driven* `packages/data/strategic_resources.json` de los **5 recursos estratégicos** (`energy`, `critical_minerals`, `semiconductors`, `strategic_food`, `advanced_tech`) y motor `packages/engine/src/systems/strategicResources.ts` con producción/demanda semanal, acuerdos bilaterales con prorrateo y conservación estricta ($\Sigma\text{export} = \Sigma\text{import}$), corte inmediato por embargos, cobertura parcial de mercado automático, penalizaciones reales de obras/inflación (`TrackedMetric`) y condiciones exportadas para Tecnología.
    -   **3.2:** motor `packages/engine/src/systems/diplomacy.ts` con relaciones bilaterales canónicas simétricas (`-100..+100`, confianza `0..100`, estados, misiones), `evaluateAiDiplomaticProposal` transparente (factores en español que suman `score`), 6 acciones tipadas, vasallaje recuperable sin *Game Over* (`establishVassalage` / `requestIndependence`), penalización por atribución Ciber (`-30` relación, `-25` confianza) e IA diplomática trimestral.
-   **Auditoría (`victoria-reviewer`):** `REQUEST_CHANGES` → corregido en `c2b24cf` (filtro `playable` en IA diplomática, protección contra acuerdos/alianzas forzados al jugador y lectura sin duplicar de afinidad simétrica desde `stepStrategicResources`) → **`APPROVE`**.
-   **Evidencia verificada:** `pnpm typecheck` (0 errores), `pnpm test` (**1278 tests pasados**: 992 engine en 59 archivos + 27 CLI + 259 web en 21 archivos) y `pnpm --filter @victoria/web build` (PASS).

### 2026-12-30 --- Cierre de Ola 4 de Capa 2 (`c2-ola-4` fusionada en `neoworld-capa-2`)

-   **Tareas completadas:**
    -   **4.1:** motor del dominio Ciber en tiempos de paz (`packages/engine/src/schema/cyber.ts`, `packages/engine/src/systems/cyber.ts`, `ENGINE_CONFIG.cyber`) con `cyberCapacity`/`cyberDefense` (`0..100`, `TrackedMetric` causal), postura defensiva, 1–2 operaciones activas (`tech_espionage`, `infra_sabotage`, `political_destabilization`), riesgo cualitativo de atribución (`low|moderate|high|extreme`), bloqueo defensivo y escalada diplomática al atribuirse (`-30` relación, `-25` confianza, posible embargo e incidentes en el Buzón).
    -   **4.2:** integración determinista completa en `WorldState`, `initWorldState.ts` y `stepWorld.ts` conectando Megaproyectos Únicos, Tecnología Híbrida, 5 Recursos Estratégicos, Diplomacia (embargos en fricciones y tributo de vasallos en fiscal) y Ciber (espionaje → tecnología, sabotaje → obras/regiones, desestabilización → política); protocolo Worker ampliado (`SELECT_TECH`, `START_UNIQUE_MEGAPROJECT`, `APPLY_DIPLOMATIC_ACTION`, `APPLY_CYBER_ACTION`) y `SaveGameSchema` v2.1.0 con migración determinista `2.0.0 → 2.1.0` verificada en `FileSystemSaveAdapter` e `IndexedDbSaveAdapter`.
-   **Auditoría (`victoria-reviewer`):** `APPROVE` (0 bloqueadores; conservación comercial `< 1e-6`, pureza/inmutabilidad, calibración 20 y 200 años y determinismo tras recarga verificados).
-   **Evidencia verificada:** `pnpm typecheck` (0 errores), `pnpm test` (**1295 tests pasados**: 1000 engine en 60 archivos + 27 CLI + 268 web en 21 archivos) y `pnpm --filter @victoria/web build` (PASS).

### 2026-12-30 --- Cierre de Ola 5 de Capa 2 (`c2-ola-5` fusionada en `neoworld-capa-2`)

-   **Tareas completadas:**
    -   **5.1:** mapa cartográfico WebGL 100 % offline (`WorldMapGL.tsx`, `mapStyle.ts`, `RegionMarkersLayer.tsx`) con Natural Earth 110m local (`packages/data/geo/world_110m.topo.json`, 177 geometrías, 0 URLs externas), 4 lentes sincronizadas, arcos geodésicos locales (acuerdos estratégicos y operaciones Ciber), LOD por zoom (`3.2`), algoritmo determinista `computeDeclusteredLabels` con 0 colisiones en Colombia y fallback SVG interactivo para jsdom/headless.
    -   **5.2:** nuevo cascarón HUD perimetral (`GameHudShell.tsx`) conectado en `App.tsx`, con iconografía SVG propia (`GameIcons.tsx`, cero emojis), `TopVitalBar` (`h-12`, 6 signos vitales con `computeProjectBudgetSummary`, `computeWeeklySciencePoints` y `<CausalTooltip>`), `LeftIconDock`, `ExpandablePanel` (`460px ↔ 860px` con `@container`), `RightOutliner` colapsable, `AlertBubbles` y `BottomLensesBar`.
    -   **5.3:** `EventDecisionModal` centrado estilo Paradox (regla anti-spoiler verificada en tests: opciones con `outcomes` muestran solo narrativa y etiqueta cualitativa `riskLabel`, cero porcentajes/pesos/efectos) e `InboxPanel` reconstruido con `@container` e historial de `narrativeResult`.
-   **Auditoría (`victoria-reviewer`):** `REQUEST_CHANGES` → corregido en `41ad5d3` (retirado `overflow-hidden` en `TopVitalBar` para no recortar tooltips/menú, `TrackedMetric` causal en el vital Ciencia, reubicación de `TutorialMissionBanner` a `bottom-16` fuera de `TopVitalBar` y scroll acotado en `RightOutliner`) → **`APPROVE`**.
-   **Evidencia verificada:** `pnpm typecheck` (0 errores), `pnpm test` (**1319 tests pasados**: 1000 engine en 60 archivos + 27 CLI + 292 web en 25 archivos) y `pnpm --filter @victoria/web build` (PASS).

### 2026-12-30 --- Cierre de Ola 6 y de Capa 2 (`c2-ola-6` fusionada en `neoworld-capa-2`)

-   **Tareas completadas:**
    -   **6.1:** vistas separadas de proyectos regionales repetibles frente a Megaproyectos Únicos (`max = 1`) en `ProjectBuildModal`, `CityDrawer` y `JournalTab`, con `ProjectBudgetBadge` (consumo de `computeProjectBudgetSummary` del motor) y resolución de obras únicas en la ilustración/lista de la ciudad (corrección real detectada en integración: `CityDrawer` y `CityIllustration` ahora consultan también `createDefaultUniqueMegaprojectCatalog`).
    -   **6.2:** paneles de Ciencia y Tecnología (`TechPanel`), Recursos Estratégicos (`ResourcesPanel` con propuesta en dos pasos y evaluación de IA) y Diplomacia/Ciber (`DiplomacyPanel` con posturas y operaciones de riesgo cualitativo), conectados a `LeftIconDock`, `ExpandablePanel` 460/860 px y al outliner.
    -   **6.3:** calibración determinista de Capa 2 (`packages/engine/tests/capa2Calibration.test.ts`, recorrido único seed 42 con checkpoints a 960/3600/9600 ticks), flujo integrado web con motor real (`apps/web/tests/capa2Flow.integration.test.tsx`), E2E Playwright offline y responsive a 1280×720 y 1920×1080 (`e2e/capa2Hud.spec.ts`), documento `docs/calibracion_neoworld_capa2.md` con tablas reales y Protocolo de Playtest Desktop (Tauri v2), y `README.md` actualizado a NeoWorld Capa 2.
-   **Evidencia verificada:**
    -   `pnpm typecheck`: PASS (0 errores en engine, CLI y web).
    -   `pnpm test`: **1329 tests pasados** (1001 engine en 61 archivos + 27 CLI en 1 archivo + 301 web en 27 archivos), incluida la calibración de 20/75/200 años.
    -   `pnpm --filter @victoria/web build`: PASS (Vite, 1021 módulos).
    -   `pnpm test:e2e e2e/capa2Hud.spec.ts`: PASS (2/2 pruebas en Chromium: 1280×720 y 1920×1080, 0 peticiones externas).
    -   `cargo check --manifest-path apps/web/src-tauri/Cargo.toml`: PASS.
    -   `cargo test --manifest-path apps/web/src-tauri/Cargo.toml --lib`: PASS (2 tests Rust).
    -   Calibración Capa 2 (seed 42): 20 años sin colapsos (CAGR mínimo COL 2.03 %, RUS 2.70 %), 12 países en Era II con acuerdos y obras; 75 años con `col_datacenters_orinoquia` completado tras `tech_e2_cyber_datacenters`; 200 años con cierre `end_of_era_2200`, 0 `NaN`/`Infinity`, conservación comercial y de acuerdos `< 1e-6`.
-   **Auditoría (`victoria-reviewer`):** `APPROVE` (0 bloqueadores; 0 URLs remotas, 0 spoilers numéricos en eventos y riesgo Ciber, 0 solapamientos verificados en Playwright a 1280×720 y 1920×1080, calibración 20/75/200 años y persistencia v2.1.0/Tauri en verde).
-   **Estado:** **Capa 2 completada (Olas 0–6)**. Pendiente: sesión humana del Protocolo de Playtest Desktop (Tauri v2) y apertura de Capa 3 según GDD.
