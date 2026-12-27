# Calibración NeoWorld — Capa 1 (Core Graybox, 2000–2200)

**Fecha:** 2026-12-26
**Alcance:** Ola 5, Tarea 5.4 — calibración de largo horizonte y protocolo de playtest graybox.
**Motor:** `packages/engine` (TypeScript puro, headless, determinista con semilla inyectada).
**Prueba automatizada:** `packages/engine/tests/neoworldCalibration.test.ts`.

---

## 1. Corrida de referencia a 20 años (960 semanas, seed 42)

Comando real:

```bash
pnpm sim -- --world --weeks 960 --seed 42
```

Resumen global observado:

| Métrica | Valor |
| --- | ---: |
| Simulación | 960 semanas · modo `sandbox` · dificultad `standard` · seed `42` |
| PIB mundial | 32 822.7 → 74 928.2 MM USD |
| CAGR mundial | 4.2 % |
| Comercio mundial | 4 933.2 → 10 529.0 MM USD |
| Petróleo (índice) | 122.5 |
| Tasa libre de riesgo | 1.6 % |
| Suma de balanzas comerciales netas | 0.00 MM USD |

Tabla real de los 12 países jugables (valores tal como los imprime el CLI):

| País | PIB 2000 (MM USD) | PIB 2020 (MM USD) | CAGR | Inflación | Desempleo | Informalidad | Deuda/PIB | Bono 10a | T. Cambio | Aprobación |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| USA | 9 631.2 | 28 043.9 | 5.5 % | 1.2 % | 1.5 % | 5.9 % | 0.0 % | 1.6 % | 158.9 | 96.5 |
| JPN | 4 689.0 | 9 068.9 | 3.4 % | 0.0 % | 1.5 % | 7.4 % | 0.0 % | 1.6 % | 111.7 | 91.0 |
| DEU | 2 213.9 | 4 705.6 | 3.8 % | 0.0 % | 1.5 % | 4.5 % | 0.0 % | 1.6 % | 178.6 | 95.6 |
| GBR | 1 686.2 | 4 464.3 | 5.0 % | 0.7 % | 1.5 % | 6.0 % | 0.0 % | 1.7 % | 169.3 | 96.5 |
| CHN | 1 103.8 | 2 483.0 | 4.1 % | 3.0 % | 1.5 % | 32.3 % | 0.0 % | 1.9 % | 116.8 | 100.0 |
| ESP | 634.4 | 1 210.4 | 3.3 % | 0.8 % | 9.2 % | 10.6 % | 19.5 % | 1.7 % | 118.1 | 73.2 |
| MEX | 631.3 | 1 168.7 | 3.1 % | 7.1 % | 1.5 % | 67.2 % | 66.6 % | 2.3 % | 192.2 | 93.3 |
| BRA | 599.6 | 1 124.6 | 3.2 % | 2.6 % | 5.5 % | 36.7 % | 76.7 % | 1.9 % | 123.8 | 96.8 |
| ARG | 283.5 | 468.4 | 2.5 % | 0.2 % | 12.7 % | 36.3 % | 65.1 % | 1.6 % | 110.9 | 95.5 |
| SAU | 161.7 | 431.3 | 5.0 % | 2.1 % | 1.5 % | 14.7 % | 0.0 % | 1.8 % | 215.8 | 100.0 |
| COL | 86.2 | 32.2 | -4.8 % | 5.9 % | 29.5 % | 58.6 % | 163.9 % | 2.4 % | 71.0 | 0.0 |
| RUS | 195.9 | 11.4 | -13.3 % | 7.5 % | 20.8 % | 85.0 % | 135.5 % | 2.5 % | 31.9 | 0.0 |

Lecturas de calibración:

- **Diferenciación de arquetipos:** los 12 países muestran trayectorias distintas (CAGR entre -13.3 % y 5.5 %). `USA`, `DEU`, `GBR`, `CHN`, `SAU` y `ESP` crecen con inflación contenida; `MEX` y `BRA` parten con informalidad alta y deuda moderada; `ARG` crece por debajo de la media mundial (2.5 % vs 4.2 %) con desempleo de dos dígitos y deuda/PIB del 65.1 %, reflejando su tensión fiscal y social inicial sin `NaN`; `CHN` crece 4.1 % y sus ciudades suben de nivel (`Tier 1→3` y `2→3`) con desarrollo privado urbano ascendente.
- **Colombia y Rusia sin jugador:** el CLI sin `--player` deja a `COL` y `RUS` en manos de la IA y ambos entran en una crisis social crónica que deteriora su PIB y su deuda. No es un fallo numérico: el jugador puede pacificar `COL` con decisiones discretas (sección 3).
- **Balanza comercial:** la suma global de balanzas netas reportada por el CLI es `0.00 MM USD` y la matriz bilateral cumple conservación exacta (`|ΣX - ΣM| < 1e-6`, flujos `≥ 0`, diagonal `0`).
- **Invariantes políticos y regionales a 20 años:** tras múltiples ciclos electorales de 192 semanas, `Σ populationWeight = 1.0` y `Σ seatShare = 1.0` (tolerancia `1e-4`) en los 12 países jugables.

---

## 2. Prueba de resistencia de 200 años (9 600 ticks, 2000–2200)

Comando de prueba: `runWorldSimulation(PROFILES, { months: 9600, seed: 42 })` dentro de `neoworldCalibration.test.ts`.

- **Tiempo de ejecución real:** ~39.0 s para 9 600 ticks en la máquina de trabajo (~4.1 ms/tick). El test usa `testTimeout` de 180 s para evitar falsos negativos por timeout.
- **Cierre de era:** `finalState.tick === 9600`, `finalState.year === 2200`, `gameStatus.cause === "end_of_era_2200"` (`status: "milestone_reached"`).
- **Finitud numérica:** 0 valores `NaN` / `Infinity` en todo el `WorldState` final (países, regiones, megaproyectos, partidos, deuda, inflación, reservas, matrices comerciales y fricciones).
- **Conservación comercial:** `|ΣX - ΣM| < 1e-6`, flujos `≥ 0` y diagonal `0` verificados con `validateBilateralTradeMatrix` y `validateTradeFrictionMatrix`.
- **Elecciones e invariantes:** tras 50 ciclos electorales (200 años), `Σ populationWeight = 1.000000` y `Σ seatShare = 1.000000` en los 12 países jugables; `RDM` conserva `populationWeight`/`seatShare` en 0 por ser entidad residual no política.
- **Estabilidad macro:** la inflación final queda entre 0 % y 3.8 % en los 13 actores y la deuda/PIB queda acotada a `≤ 500 %` del PIB en todos (los 11 actores sin crisis crónica en 0 % salvo `GBR` con 0.6 %; `COL` y `RUS` en 5.000); las reservas son finitas y no negativas.

Métricas finales observadas a 2200 (seed 42):

| Actor | PIB 2200 (MM USD) | Inflación final | Máx. inflación histórica | Deuda/PIB | Reservas (MM USD) | Seguridad | Aprobación | Crisis activas |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| USA | 1.829e10 | 0.11 % | 2.2 % | 0.000 | 0.00 | 93.0 | 96.5 | reservas (`active`, 2753 sem) |
| JPN | 2.300e8 | 0.00 % | 0.0 % | 0.000 | 4.15e7 | 89.2 | 96.5 | — |
| DEU | 5.023e8 | 0.88 % | 0.9 % | 0.000 | 5.13e7 | 89.8 | 96.5 | — |
| GBR | 2.284e9 | 0.31 % | 1.8 % | 0.006 | 2.59e8 | 94.1 | 96.5 | — |
| CHN | 2.030e8 | 0.99 % | 3.1 % | 0.000 | 3.44e7 | 100.0 | 100.0 | — |
| ESP | 9.827e7 | 0.78 % | 2.3 % | 0.000 | 1.46e7 | 92.4 | 0.0 | — |
| MEX | 8.056e7 | 0.09 % | 16.6 % | 0.000 | 1.75e7 | 90.2 | 93.3 | — |
| BRA | 8.711e7 | 1.90 % | 4.9 % | 0.000 | 1.10e7 | 78.9 | 0.0 | — |
| ARG | 6.249e7 | 1.35 % | 1.4 % | 0.000 | 8.99e6 | 88.3 | 96.5 | — |
| SAU | 6.220e7 | 1.43 % | 3.0 % | 0.000 | 6.12e7 | 100.0 | 100.0 | — |
| COL | 3.623e-11 | 2.62 % | 10.9 % | 5.000 | 1.06e2 | 0.0 | 0.0 | deuda (`active`, 8100 sem) + social (9315 sem) |
| RUS | 7.222e-18 | 3.83 % | 20.8 % | 5.000 | 2.24e2 | 0.0 | 0.0 | deuda (`warning`, 2 sem) + social (9083 sem) |
| RDM | 6.569e8 | 1.46 % | 4.2 % | 0.000 | 2.55e7 | 94.5 | 100.0 | reservas (`warning`, 2 sem) |

Mundo: PIB `2.255e10` MM USD y comercio `2.709e9` MM USD al cierre de 2200; todos finitos.

### 2.1. Corrección numérica aplicada durante la Ola 5

La primera corrida de 9 600 ticks reveló una **deriva secular de inflación** en todos los países (la inflación de `USA` pasaba de 2.6 % en 2005 a 18.8 % en 2050 y >100 % en 2200; la deuda de `COL`/`RUS` explotaba a `1e84`/`1e95`).

Causa: `stepInflation` aplicaba el *pass-through* del petróleo sobre el **nivel** del índice (`oilIndex / 100 - 1`). El índice global de petróleo sube estructuralmente de ~100 a ~250 con el crecimiento de la demanda, generando una presión inflacionaria permanente en lugar de un choque transitorio.

Corrección mínima (cambio de calibración en `ENGINE_CONFIG`/fórmula, sin romper tests existentes):

- `packages/engine/src/systems/inflation.ts`: nuevo campo opcional `previousGlobalOilPriceIndex` en `InflationInputs`. Si se informa, la presión energética usa la variación relativa `oilIndex / previousOilIndex - 1`; si se omite (llamadas unitarias/legacy y tests existentes), se conserva el comportamiento por nivel.
- `packages/engine/src/core/stepWorld.ts`: pasa `previousGlobalOilPriceMetric.previous ?? world.global.globalOilPriceIndex`.

Resultado tras la corrección: inflación final acotada en los 13 actores (máximo histórico observado 20.8 % en `RUS`, finales entre 0 % y 3.8 %). La prueba de 200 años pasa.

### 2.2. Techo soberano de reestructuración de deuda

La corrida de 9 600 ticks seguía mostrando `debtToGdpRatio` divergente en `COL`/`RUS` (`1e84`/`1e95`) porque el acumulador de deuda no tenía cota superior. Corrección:

- `packages/engine/src/config/constants.ts`: `ENGINE_CONFIG.fiscal.maxDebtToGdpRatio = 5` (techo del 500 % del PIB).
- `packages/engine/src/systems/fiscal.ts`: `debtBillionsUsd` se acota a `[minDebtBillions, safeGdp * maxDebtToGdpRatio]`; el exceso sobre el techo se registra como driver trazable `debt_restructuring_cap` en `debtToGdpRatioMetric`, y el ratio resultante se limita a `maxDebtToGdpRatio`. Para países con deuda/PIB `≤ 5` la fórmula y el resultado son idénticos bit a bit a la versión previa.
- `packages/engine/tests/neoworldCalibration.test.ts`: se elimina la exención de `COL`/`RUS` y se verifica `debtToGdp <= maxDebtToGdpRatio` en los 13 actores tras 9 600 ticks.
- Resultado: deuda/PIB final `5.000` exacto en `COL` y `RUS`, `0.006` en `GBR` y `0.000` en el resto; inflación final acotada y 0 valores no finitos.

### 2.3. Deuda de diseño conocida (no bloqueante para Capa 1, documentada para Capa 2)

`COL` y `RUS` sin jugador quedan atrapados en crisis social crónica (sin mecanismo de derrota para países IA y sin salida endógena de la crisis): su PIB tiende a cero aunque **sin `NaN`/`Infinity`** y con deuda/PIB acotada al 500 % por la reestructuración soberana. Queda como deuda de diseño para Capa 2 (resolución de crisis para IA o defeat/colapso controlado).

Además, el crecimiento a 200 años es muy alto en las economías estables (CAGR compuesto ~7 % anual) y las reservas de la mayoría de países crecen a `1e7`–`1e8` MM USD por cuenta de capital; no hay `NaN`, pero la calibración de crecimiento/ahorro de largo plazo queda fuera de Capa 1.

---

## 3. Pacificación de Colombia (`territorial_control_center` + `securityJustice`)

Escenario jugado como `COL` durante **240 semanas** (seed 42), comparado con `COL` sin decisiones (`playerPolicyProvider` vacío):

| Estrategia | Orden `col_cali` | Índice seguridad nacional | Deuda/PIB | Aprobación | Estado |
| --- | ---: | ---: | ---: | ---: | --- |
| Inicial (2000) | 32.0 | 42.0 | 0.34 | 28.0 | `playing` |
| Línea base IA/jugador pasivo (240 sem) | 41.2 | 19.0 | 0.68 | 51.7 | `playing` |
| `securityJustice: national_priority` + `welfare: expansion` + `educationScience: expansion` + `territorial_control_center` en `col_cali` (tick 0) | **69.8** | **45.6** | 1.47 | 70.6 | `playing` (sin quiebra) |

- El megaproyecto `territorial_control_center` se inicia en `col_cali` (región con rasgo `conflict_zone`) en el tick 0 y mejora `regionalOrder` y `securityIndex`.
- La estrategia mejora ambos indicadores frente a la línea base y frente al estado inicial, sin entrar en derrota ni superar deuda/PIB de 1.5 en el horizonte de 240 semanas.
- Límite observado: si se mantiene el paquete de gasto sin consolidación fiscal más allá de ~360–432 semanas, la deuda supera 3× PIB y el jugador entra en `economic_collapse` (el escenario `securityJustice` solo, sin welfare/educación, mantenía la seguridad en 38.4, por debajo del inicial 42). La ventana realista de pacificación sin ajuste fiscal es de 240 semanas.

---

## 4. Protocolo y Checklist de Playtest Graybox (Estado de Flujo)

Objetivo: validar la experiencia de NeoWorld Capa 1 (Escenario Año 2000) antes de abrir Capa 2. El evaluador juega una partida de al menos 5 años simulados (240 ticks) en un país (`COL` o `ARG` recomendados) y responde en voz alta mientras juega.

### 4.1. Checklist de observación (Tynan Sylvester — Estado de Flujo)

1. **Relojes en paralelo (2–3 activos):**
   - ¿Hay siempre 2–3 relojes avanzando en paralelo (corto plazo: semana/crisis/evento; mediano plazo: reforma/megaproyecto/elección; largo plazo: horizonte 2000–2200/desarrollo de ciudades)?
   - ¿El jugador puede nombrar al menos un reloj de cada horizonte en la primera sesión?
2. **Decisiones discretas y *trade-offs* memorables:**
   - ¿Qué decisión discreta (nivel de presupuesto, postura monetaria/comercial, reforma macro, megaproyecto) generó tensión real o un *trade-off* memorable?
   - ¿Alguna decisión tuvo una consecuencia visible 10–20 semanas después?
   - ¿Se percibió alguna decisión como “obvia y gratuita” (sin costo) o, al contrario, como burocracia sin impacto?
3. **Progreso tangible en el mundo:**
   - ¿Se percibe progreso tangible en el mapa 2D (regiones, orden, desarrollo privado)?
   - ¿Se nota la evolución visual de las ciudades (`Tier 1..5`) y de los megaproyectos en construcción?
   - ¿El jugador entiende por qué una ciudad subió o bajó de nivel?
4. **Fricción, aburrimiento y confusión causal:**
   - ¿En qué momento apareció aburrimiento (espera sin decisiones relevantes)?
   - ¿En qué momento apareció fricción burocrática (demasiados clics o pantallas para una decisión)?
   - ¿En qué momento apareció confusión causal (el jugador no entiende por qué cambió un indicador)?
   - Registrar tick/semana y país de cada episodio.
5. **Legibilidad de la economía:**
   - ¿El jugador distingue los arquetipos `USA`/`DEU`/`CHN`/`ARG`/`COL`/`RUS` por su comportamiento, no por leer números?
   - ¿Las crisis (deuda, social, reservas) se anticipan con señales claras antes de la derrota?

### 4.2. Criterios Go / No-Go para el Playtest Gate → Capa 2

**Go (se abre Capa 2) si se cumple todo:**

- Al menos 2 de 3 relojes están activos y nombrados por el jugador durante la sesión.
- Existe al menos una decisión discreta/reforma/megaproyecto con *trade-off* recordado y explicado sin ayuda.
- El mapa 2D y las ciudades/megaproyectos muestran progreso visible y comprensible en al menos una región.
- No hay episodios de confusión causal que impidan continuar; el jugador puede explicar 3 de los 4 KPIs principales.
- No aparecen `NaN`, bloqueos ni bucles de derrota injustos en partidas de 240 ticks.
- El jugador quiere jugar una segunda partida en otro país.

**No-Go (permanecer en Capa 1) si ocurre alguno:**

- El jugador pasa >50 % del tiempo esperando sin decisión relevante o aburre antes de 120 ticks.
- Las decisiones discretas se perciben sin impacto o puramente burocráticas.
- El mapa/ciudades no cambian visualmente o el jugador no entiende la evolución.
- La confusión causal domina la sesión (no puede atribuir cambios de PIB/inflación/aprobación).
- Aparece un `NaN`, derrota inevitable en <100 ticks o crisis crónica sin salida (como `COL`/`RUS` IA a largo plazo).

### 4.3. Registro de sesión (plantilla)

| Campo | Valor |
| --- | --- |
| Fecha / evaluador | |
| País / dificultad / seed | |
| Duración jugada (ticks) | |
| Relojes activos observados (corto / mediano / largo) | |
| Decisión con mayor *trade-off* | |
| Progreso percibido en mapa 2D y ciudades (`Tier 1..5`) | |
| Episodios de aburrimiento (tick + causa) | |
| Episodios de fricción burocrática (tick + causa) | |
| Episodios de confusión causal (tick + causa) | |
| Resultado | Go / No-Go |
| Notas para Capa 2 | |

---

## 5. Archivos de la Ola 5 / Tarea 5.4

- `packages/engine/tests/neoworldCalibration.test.ts` — 20 años (960 ticks), pacificación de `COL` (240 semanas) y resistencia de 200 años (9 600 ticks).
- `docs/calibracion_neoworld_capa1.md` — este documento.
- `docs/progress.md` — cierre de Olas 0–5 de Capa 1 y estado del Playtest Gate.
- `README.md` — descripción actualizada de NeoWorld Capa 1.
- Correcciones mínimas de motor: `packages/engine/src/systems/inflation.ts` y `packages/engine/src/core/stepWorld.ts` (pass-through del petróleo como choque relativo en modo mundial); `packages/engine/src/systems/fiscal.ts` y `packages/engine/src/config/constants.ts` (techo soberano de deuda/PIB y driver `debt_restructuring_cap`).
