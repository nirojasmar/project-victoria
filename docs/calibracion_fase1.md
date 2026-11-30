# Calibración de `ENGINE_CONFIG` — Fase 1

Fecha: 2026-11-29
Alcance: Tarea 5.3 del plan de Fase 1. Se ajustaron únicamente constantes de
`packages/engine/src/config/constants.ts`; no se añadió lógica por país ni se modificaron fórmulas.

## Metodología

Se ejecutó el CLI sin intervención durante 120 meses con `seed = 42` para USA, DEU, COL y ARG:

```bash
pnpm sim -- --country <ID> --months 120 --seed 42
```

Los valores "antes" corresponden a la configuración previa (crecimiento desbordado y deuda
explosiva en USA/DEU, deflación artificial en COL/ARG). Los valores "después" son la salida del CLI
con la configuración calibrada. El PIB se expresa en miles de millones USD y las tasas en porcentaje.

## Constantes modificadas

| Constante | Antes | Después | Razón |
| --- | ---: | ---: | --- |
| `economy.sensitivityScale` | 0.001 | 0.00024 | Los drivers positivos (clima de inversión, estabilidad, infraestructura) añadían ~2.2 pp anuales sobre la base sectorial (~2.1%). Con 0.00024 el crecimiento de USA/DEU queda en ~3.0% y se mantiene la dirección de todos los efectos. |
| `fiscal.revenueWeights.income` | 0.35 | 2.5 | Con la recaudación previa USA gastaba ~45% del PIB contra ~25% de ingresos y la deuda explotaba. El peso alto de renta acerca el balance primario de USA a cero sin tocar el perfil ni las tasas nacionales. |
| `fiscal.revenueWeights.corporate` | 0.5 | 0.5 | Sin cambios. |
| `fiscal.revenueWeights.consumption` | 0.65 | 0.65 | Sin cambios. |
| `fiscal.inflationPassThrough` | 0.5 | 0.4 | Reduce la retroalimentación inflación → rendimiento de deuda. Con 0.45 Argentina entraba en espiral de deuda (1264% del PIB en 120 meses); con 0.4 el deterioro sigue siendo visible pero acotado. |
| `inflation.inertiaWeight` | 0.7 | 0.999 | Una inflación crónica como la argentina no puede converger al piso en un mes. La inercia alta conserva el 48% inicial y lo hace descender lentamente sin plan. |
| `inflation.pressureWeight` | 0.3 | 0.0015 | Evita que presiones mensuales pequeñas muevan la inflación decenas de puntos. La respuesta a tasas y tipo de cambio sigue existiendo y es la esperada por los tests direccionales. |

El resto de `ENGINE_CONFIG` (depreciación, eficiencias, betas sectoriales, Okun, primas de deuda,
elasticidades comerciales, política) quedó intacto.

## Resultados antes / después (120 meses, seed 42)

| País | Métrica | Inicio | Antes | Después |
| --- | --- | ---: | ---: | ---: |
| USA | PIB | 23 725.7 | 35 572.1 | 31 824.1 |
| USA | Crecimiento anual promedio | — | 4.1% | 2.98% |
| USA | Inflación final | 4.7% | 3.04% | 4.7% |
| USA | Deuda/PIB final | 125.0% | 258 417% | 114.9% |
| USA | Bono 10a final | 1.47% | 100% | 4.0% |
| USA | Índice cambiario final | 100 | 340.8 | 430 |
| DEU | PIB | 4 355.3 | 6 676.1 | 5 846.0 |
| DEU | Crecimiento anual promedio | — | 4.4% | 3.0% |
| DEU | Inflación final | 3.07% | 2.73% | 3.2% |
| DEU | Deuda/PIB final | 67.4% | 4 198.8% | 0.0% |
| DEU | Bono 10a final | -0.38% | 100% | 2.8% |
| DEU | Índice cambiario final | 100.85 | 100.85 | 101 |
| COL | PIB | 318.5 | 388.5 | 395.7 |
| COL | Crecimiento anual promedio | — | 2.0% | 2.2% |
| COL | Inflación final | 3.5% | -2.27% | 3.2% |
| COL | Deuda/PIB final | 64.4% | 62.4% | 25.8% |
| COL | Bono 10a final | 9.93% | 0.37% | 2.8% |
| COL | Informalidad final | 63.2% | 67.6% | 67.2% |
| COL | Infraestructura transporte final | 58 | — | 55 |
| ARG | PIB | 486.6 | 640.0 | 602.5 |
| ARG | Crecimiento anual promedio | — | 2.8% | 2.16% |
| ARG | Inflación final | 48.4% | -5.0% | 43.6% |
| ARG | Deuda/PIB final | 81.0% | 56.7% | 167.1% |
| ARG | Bono 10a final | 13.0% | -1.0% | 30.0% |
| ARG | Índice cambiario final | 100 | 0.41 | 187 |
| ARG | Aprobación final | 34.0% | 82.3% | 0.0% |

Lectura:

- USA y DEU crecen ~3.0% anual, dentro del rango 0.5%–3.0% (CAGR 2.98% y 3.0%), sin
  hiperinflación. La deuda de USA se estabiliza y baja; la de DEU llega a 0 porque el modelo no
  tiene activos y un superávit solo puede amortizar deuda.
- COL conserva informalidad alta (67%), infraestructura de transporte rezagada (55) y crecimiento
  moderado (2.2%), sin deflación. Su deuda baja porque la recaudación calibrada para USA resulta
  holgada con la mezcla tributaria colombiana.
- ARG mantiene inflación crónica (43.6% al mes 120), deprecia el índice cambiario de 100 a 187 y
  eleva la deuda de 81% a 167% sin ajuste. Ya no converge automáticamente al piso de deflación.

## Escenario de estabilización argentina

El test `packages/engine/tests/calibration.test.ts` aplica un plan simple durante 120 meses:
tasa de política monetaria de 45% y recorte de 10% en todas las partidas de gasto del perfil.

| Métrica | ARG sin plan | ARG con estabilización |
| --- | ---: | ---: |
| Crecimiento anual promedio | 2.16% | 2.00% |
| Inflación final | 43.6% | 43.0% |
| Deuda/PIB final | 167.1% | 53% |
| Bono 10a final | 30.0% | 18.7% |
| Índice cambiario final | 187 | 85 |
| Reservas finales | 335 | 217 |

El plan detiene la espiral de deuda y revierte la depreciación, aunque la inflación solo cede
lentamente por la inercia configurada. Es el comportamiento buscado: sin ajuste hay deterioro; con
ajuste hay mejora visible, no magia instantánea.

## Limitación estructural

`revenueWeights` es único para todos los países, pero las mezclas tributarias de los perfiles son
muy distintas (USA depende de renta; DEU y COL tienen tasas corporativas y de consumo altas). Un
vector que equilibra a USA necesariamente deja superávit en DEU, COL y ARG. Por eso la deuda de DEU
llega a 0 y la de COL/ARG cae más de lo que caería con una calibración específica. Se acepta como
límite del modelo de Fase 1; la alternativa sería calibrar por país, prohibido por el alcance.

## Verificación

- `packages/engine/tests/calibration.test.ts`: 4 tests de arquetipos y escenario ARG.
- `packages/engine/tests/inflation.test.ts`: aserciones ajustadas para derivar de
  `ENGINE_CONFIG.inflation` en lugar de valores fijos.
- `pnpm typecheck` y `pnpm test` ejecutados sobre el monorepo.
