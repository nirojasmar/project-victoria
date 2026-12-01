# Progreso del proyecto --- Project Victoria

**Última actualización:** 2026-12-01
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

-   [`docs\objetivo_del_mvp.md`](docs/objetivo_del_mvp.md)
-   [`docs\outline_tecnico_y_esquema_de_datos.md`](docs/outline_tecnico_y_esquema_de_datos.md)
-   [`docs\hoja_de_ruta_del_proyecto.md`](docs/hoja_de_ruta_del_proyecto.md)

## 2. Estado por fase del roadmap

| Fase | Estado | Notas |
| --- | --- | --- |
| 0. Cimientos, Diseño Matemático y Datos | Terminada | Monorepo configurado, perfiles de datos inicializados y fórmulas matemáticas definidas. |
| 1. Motor headless de un país | Terminada | Motor determinista + CLI de 10 años con tabla, CSV y JSON. Verificado con 204 tests. Falta fusionar `fase-1` a `main`. |
| 2. Mundo interconectado e IA básica | Terminada | 13 entidades (12 países + `RDM`), comercio bilateral, mercados globales, eventos 2022, IA por reglas y simulación mundial en consola. Verificado con 393 tests y calibración global a 120 meses. |
| 3--6 | No iniciadas | Dashboard jugable MVP, profundidad socioeconómica, I+D/defensa y expansión global. |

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

La Fase 2 siguió el plan de ejecución en cinco olas (0 a 4) más las tareas de integración 5.1 a
5.4, todas cerradas:

0. Cierre de deudas técnicas de Fase 1: semilla inyectada y estocasticidad determinista.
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
| `packages/engine/src/systems/ai.ts` | Política monetaria, fiscal, arancelaria y de infraestructura. |
| `packages/engine/src/schema/worldState.ts` | Contratos Zod del mundo y sus decisiones. |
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
- `pnpm test`: 393 tests pasados (371 engine + 22 CLI).
- `tests/worldCalibration.test.ts`: 14 tests deterministas que cubren `sandbox` e
  `historical_2022` durante 120 meses: CAGR mundial 1.5 %–3.5 %, comercio proporcional al PIB,
  tasa libre de riesgo 0.5 %–10 %, petróleo y bonos en rango, desarrollados sin hiperinflación ni
  deuda explosiva, `ARG` con inflación contenida y reservas positivas, emergentes diferenciados,
  `RDM` estable, determinismo y finitud numérica.
- `tests/worldInvariants.test.ts` y `tests/worldContagion.test.ts` verifican invariantes de las 13
  entidades, conservación del comercio, contagio comercial y financiero, y los eventos de 2022.
- Corridas de referencia (120 meses, seed 42):

| Métrica | `sandbox` | `historical_2022` |
| --- | ---: | ---: |
| PIB mundial | 97 100.0 → 128 246.4 | 97 100.0 → 127 790.2 |
| CAGR mundial | 2.82 % | 2.78 % |
| Comercio mundial | 18 203.2 → 23 740.6 | 18 203.2 → 23 579.4 |
| Tasa libre de riesgo | 5.2 % | 5.4 % |

### 2.9. Calibración global y límites conocidos

Se ajustaron solo tres constantes de `ENGINE_CONFIG` (detalle y justificación en
[`docs/calibracion_fase2.md`](calibracion_fase2.md)):

| Constante | Antes | Después | Efecto |
| --- | ---: | ---: | --- |
| `fiscal.yieldSmoothing` | 0.25 | 0.06 | Rompe la espiral tasa libre ↔ bono; la tasa global baja de 37 %–43 % a ~5 %. |
| `ai.taylorInflationWeight` | 1.5 | 0.5 | Evita que `ARG` suba la tasa por encima del 100 %, aprecie extremadamente y agote reservas. |
| `ai.neutralRealRate` | 0.02 | 0.005 | Permite recortes de tasa coherentes en economías de baja inflación como `JPN`. |

Resultados de referencia a 120 meses con seed 42:

| País | PIB inicial → final (`sandbox`) | CAGR | Inflación final | Deuda/PIB | Bono 10a |
| --- | --- | ---: | ---: | ---: | ---: |
| USA | 23 725.7 → 31 859.1 | 2.99 % | 4.9 % | 100.6 % | 5.24 % |
| JPN | 5 225.9 → 7 027.8 | 3.01 % | 2.6 % | 195.6 % | 5.25 % |
| DEU | 4 355.3 → 5 866.1 | 3.02 % | 4.3 % | 76.2 % | 5.14 % |
| ARG | 486.6 → 595.2 | 2.04 % | 28.7 % | 86.4 % | 7.81 % |
| RDM | 34 331.5 → 44 869.7 | 2.71 % | — | — | — |

Limitaciones aceptadas para Fase 2 (no bloqueantes, diferidas a Fase 3/4):

- El canal directo aranceles → PIB sectorial no existe; `worldContagion.test.ts` lo documenta con
  `test.fails`. Los aranceles sí reducen exportaciones y balanza comercial.
- USA termina con reservas en cero por su déficit comercial estructural; solo `ARG` exige reservas
  positivas y las conserva.
- `RUS` no acumula deuda por superávit extractivo persistente; no hay oferta exógena de bonos.
- `ARG` mantiene aprobación cero tras una década de inflación cercana al 29 %.
- Persisten el vector único de `revenueWeights`, la tasa libre de riesgo única, los eventos
  limitados a 2022 y el comercio agregado sin composición sectorial.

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

-   Se ejecutaron ambos modos del CLI mundial durante 120 meses con seed 42 y se ajustaron solo tres constantes de `ENGINE_CONFIG`: `fiscal.yieldSmoothing` 0.25 → 0.06, `ai.taylorInflationWeight` 1.5 → 0.5 y `ai.neutralRealRate` 0.02 → 0.005. El detalle y las tablas están en `docs/calibracion_fase2.md`.
-   Antes de calibrar, la tasa libre de riesgo terminaba en 37 %–43 % y los índices cambiarios de casi todos los países superaban 190 por una espiral entre la tasa libre y los bonos. Después, la tasa libre queda en 5.2 % (`sandbox`) y 5.4 % (`historical_2022`), el PIB mundial crece 2.82 % y 2.78 % anual, y el comercio acompaña al PIB sin explotar ni caer a cero.
-   Verificado: los cinco desarrollados no entran en hiperinflación ni superan 300 % de deuda/PIB; `ARG` baja la inflación de 48.4 % a ~29 %, conserva reservas positivas y no colapsa el tipo de cambio; los seis emergentes restantes muestran CAGR diferenciados entre 2.3 % y 2.8 %; el `RDM` crece 2.71 % en ambos modos.
-   Limitaciones registradas para Fase 3/4: canal directo aranceles → PIB sectorial ausente (ya documentado con `test.fails` en `worldContagion.test.ts`), reservas de USA en cero, deuda de `RUS` en cero, aprobación de `ARG` en cero, vector fiscal único, tasa libre única, eventos solo de 2022 y comercio sin composición sectorial.

### 2026-12-01 --- Cierre verificado de Fase 2

-   `pnpm typecheck`: correcto en engine y CLI, 0 errores.
-   `pnpm test`: 393 tests pasados (371 engine + 22 CLI), incluidos `worldCalibration`, `worldInvariants`, `worldContagion`, `stepWorld` y los 14 tests nuevos de calibración global.
-   `pnpm sim -- --world --months 120 --seed 42` y la variante `--mode historical_2022`: ambas terminan sin errores, con tabla de 12 países, resumen global coherente y los ocho eventos históricos de 2022 disparados en el modo histórico.
-   La Fase 2 queda formalmente cerrada. Pendiente no bloqueante heredado: fusionar la rama de trabajo a `main`, actualizar el README y limpiar ramas `f1-*`/`t3/*`.
