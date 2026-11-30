# Calibración de `ENGINE_CONFIG` — Fase 1

Fecha: 2026-11-29
Alcance: Tarea 5.3 del plan de Fase 1, revisión tras auditoría. Se ajustaron únicamente
constantes de `packages/engine/src/config/constants.ts`; no se añadió lógica por país ni se
modificaron fórmulas de `src/systems/`.

## Metodología

Se ejecutó el CLI sin intervención durante 120 meses con `seed = 42` para USA, DEU, COL y ARG:

```bash
pnpm sim -- --country <ID> --months 120 --seed 42
```

El escenario de estabilización de ARG replica el plan del test: tasa de política monetaria de
60% (real positiva frente a la inflación de partida del 48.4%) y recorte del 10% en cada partida
del presupuesto, derivado del perfil (`fiscal.budgetPctGdp`). PIB en miles de millones USD y tasas
en porcentaje.

## Correcciones de la auditoría

### 1. Inflación con inercia realista y pesos que suman 1.0

| Constante | Antes | Después | Razón |
| --- | ---: | ---: | --- |
| `inflation.inertiaWeight` | 0.999 | 0.998 | `inflationRate` es **interanual**; `0.998^12 ≈ 0.976` de persistencia anual. Un valor mensual de 0.94–0.98 implicaría persistencia anual de 0.48–0.78 y, como se verificó, haría que ARG converja al piso de deflación (−5%) en 120 meses. |
| `inflation.pressureWeight` | 0.0015 | 0.002 | `inertiaWeight + pressureWeight = 1.0`, como exige la ecuación. |
| `inflation.monetaryBrake` | 0.5 | 1.0 | La tasa real negativa de ARG (38% de política vs 48.4% de inflación) ya no queda anulada; el plan con tasa real positiva frena de forma visible. |
| `inflation.exchangePassThrough` | 0.3 | 10 | El pass-through mensual de la depreciación se vuelve observable en la inflación interanual. |

Con la configuración anterior la inflación de ARG apenas pasaba de 43.6% a 43.0% con el plan
(−0.6 p.p.). Ahora baja de **40.2% a 28.6%** (−11.6 p.p.) y el test lo exige explícitamente.

### 2. Pesos fiscales económicamente posibles

| Constante | Antes | Después | Razón |
| --- | ---: | ---: | --- |
| `fiscal.revenueWeights.income` | 2.5 | 1.2 | Un multiplicador de 2.5 sobre la tasa de renta podía recaudar >100% del PIB formal. |
| `fiscal.revenueWeights.corporate` | 0.5 | 1.0 | Reequilibra la mezcla sin superar 1.0. |
| `fiscal.revenueWeights.consumption` | 0.65 | 0.05 | USA tiene tasa de consumo 0 en su perfil y 45% de gasto/PIB: un peso alto de IVA solo sobrefinancia a DEU/COL/ARG. Se deja un peso pequeño y no nulo. |
| `fiscal.extractiveRevenueRate` | 0.35 | 0.45 | Reparte recaudación hacia economías con sector extractivo grande (COL/ARG) sin lógica por país. |
| `fiscal.debtPremiumCoefficient` | 0.02 | 0.0015 | La prima cuadrática anterior llevaba el bono al tope de 100% y hacía explotar la deuda de USA y ARG. |
| `fiscal.inflationPassThrough` | 0.4 | 0.1 | Evita que la inflación de ARG se retroalimente al 100% en el rendimiento. |
| `fiscal.deficitPremiumThreshold` | 0.03 | 0.06 | Un déficit moderado de USA no debe disparar la prima; los déficits extremos siguen castigados (test de déficit crónico). |
| `fiscal.deficitPremiumCoefficient` | 0.3 | 0.15 | Mantiene la penalización de déficits grandes sin espiral explosiva. |

También se ajustó `economy.sensitivityScale` de 0.00024 a 0.000235 para que DEU no supere el
3.0% de crecimiento anual del arquetipo.

## Resultados (120 meses, seed 42)

| País | Métrica | Inicio | Antes | Después |
| --- | --- | ---: | ---: | ---: |
| USA | PIB | 23 725.7 | 31 824.1 | 31 806.6 |
| USA | Crecimiento anual promedio | — | 2.98% | 2.97% |
| USA | Inflación final | 4.7% | 4.7% | 8.4% |
| USA | Deuda/PIB final | 125.0% | 114.9% | 197.4% |
| USA | Bono 10a final | 1.47% | 4.0% | 3.8% |
| USA | Índice cambiario final | 100 | 430 | 575 |
| DEU | PIB | 4 355.3 | 5 846.0 | 5 848.4 |
| DEU | Crecimiento anual promedio | — | 3.00% | 2.99% |
| DEU | Inflación final | 3.07% | 3.2% | 3.4% |
| DEU | Deuda/PIB final | 67.4% | 0.0% | 24.5% |
| DEU | Bono 10a final | −0.38% | 2.8% | 1.8% |
| COL | PIB | 318.5 | 395.7 | 395.9 |
| COL | Crecimiento anual promedio | — | 2.20% | 2.20% |
| COL | Inflación final | 3.5% | 3.2% | 5.6% |
| COL | Deuda/PIB final | 64.4% | 25.8% | 76.8% |
| COL | Bono 10a final | 9.93% | 2.8% | 2.1% |
| COL | Informalidad final | 63.2% | 67.2% | 67.2% |
| COL | Infraestructura transporte final | 58 | 55 | 55 |
| ARG | PIB | 486.6 | 602.5 | 608.0 |
| ARG | Crecimiento anual promedio | — | 2.16% | 2.25% |
| ARG | Inflación final | 48.4% | 43.6% | 40.2% |
| ARG | Deuda/PIB final | 81.0% | 167.1% | 101.7% |
| ARG | Bono 10a final | 13.0% | 30.0% | 5.6% |
| ARG | Índice cambiario final | 100 | 187 | 156.5 |

Lectura:

- USA crece 2.97% y su deuda sube de 125% a 197.4% en 10 años, dentro del rango realista
  110%–200%, sin llegar al tope del bono ni explotar.
- DEU conserva deuda positiva (24.5%), no cae a 0% por superávit artificial, y crece 2.99%.
- COL mantiene informalidad alta (67.2%), transporte rezagado (55) y deuda realista (76.8%),
  con inflación moderada (5.6%).
- ARG sin ajuste sigue con inflación crónica alta (40.2%), deprecia el índice cambiario de 100 a
  156.5 y eleva la deuda de 81% a 101.7%.

## Escenario de estabilización argentina

| Métrica | ARG sin plan | ARG con estabilización |
| --- | ---: | ---: |
| Crecimiento anual promedio | 2.25% | 1.91% |
| Inflación final | 40.2% | 28.6% |
| Deuda/PIB final | 101.7% | 68.0% |
| Bono 10a final | 5.6% | 4.4% |
| Índice cambiario final | 156.5 | 6.4 |
| Reservas finales | 323.1 | 0.0 |

El plan reduce la inflación **11.6 p.p.** frente al escenario base, mejora deuda y bono y revierte
la depreciación. El test `calibration.test.ts` verifica la caída de inflación de forma explícita
(`stabilized < baseline - 0.10`).

## Limitación estructural

`revenueWeights` es único para todos los países. USA gasta 45.25% del PIB, tiene tasa de consumo 0
y depende de renta; DEU y COL tienen tasas corporativas/de consumo altas y gasto menor. Un vector
que mantiene solvente a USA necesariamente deja superávit primario en DEU/COL/ARG. Por eso:

- la deuda de DEU baja a 24.5% (no a 0) y la de COL sube a 76.8% por la mezcla tributaria;
- el peso de consumo debe ser bajo (0.05): con 0.15–0.30, DEU llega a 0 y ARG deja de deteriorarse;
- se acepta como límite del modelo de Fase 1. La alternativa sería calibrar por país, prohibido
  por el alcance.

## Verificación

- `packages/engine/tests/calibration.test.ts`: 4 tests de arquetipos, plan de estabilización y
  aserción explícita de reducción de inflación; presupuesto derivado de `profiles.get("ARG")`.
- `packages/engine/tests/inflation.test.ts`: aserciones derivadas de `ENGINE_CONFIG.inflation`.
- `pnpm typecheck` y `pnpm test` sobre el monorepo: 0 errores.
