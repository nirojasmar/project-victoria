# Progreso del proyecto --- Project Victoria

**Última actualización:** 2026-11-29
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
| 2. Mundo interconectado e IA básica | No iniciada | Siguiente fase: comercio bilateral entre 13 entidades, choques globales, IA por reglas y calibración global. |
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
pnpm sim -- --country ARG --months 120 --csv > arg.csv
pnpm sim -- --country USA --months 120 --json > usa.json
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
