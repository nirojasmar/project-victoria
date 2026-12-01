# Calibración global — Fase 2

Fecha: 2026-12-01
Alcance: Tarea 5.4 del plan de Fase 2. Se ajustaron constantes de
`packages/engine/src/config/constants.ts` y se corrigió el lazo fiscal entre la tasa libre de
riesgo global y el bono del emisor de divisa de reserva (`fiscal.ts`, `globalMarkets.ts` y
`stepWorld.ts`). No se añadió lógica por país. El objetivo es que las 12 economías jugables y el
Resto del Mundo (`RDM`) evolucionen de forma conjunta y plausible durante 120 meses en los modos
`sandbox` e `historical_2022`.

## Metodología

Se ejecutó el CLI mundial sin intervención durante 120 meses con `seed = 42` (2022–2032):

```bash
pnpm sim -- --world --months 120 --seed 42
pnpm sim -- --world --months 120 --seed 42 --mode historical_2022
pnpm sim -- --world --months 240 --seed 42
```

El modo `sandbox` parte de los perfiles de 2022 sin catálogo de eventos. El modo
`historical_2022` carga `packages/data/events_2022.json` y aplica los ocho eventos históricos de
2022. PIB y comercio en miles de millones USD; tasas e índices en porcentaje salvo el índice
cambiario, que es una base 100 relativa al inicio. Las reservas se inspeccionaron con un script
temporal sobre `createInitialWorldState` + `runWorldSimulation` con la misma semilla, porque el
resumen del CLI no las exporta.

La verificación automatizada vive en `packages/engine/tests/worldCalibration.test.ts`: corre ambos
modos con estocasticidad desactivada para que las aserciones sean deterministas y comprueba PIB
mundial, comercio, tasa libre de riesgo, petróleo, deuda e inflación de los países desarrollados,
reservas de `ARG`, diferenciación de los emergentes, estabilidad del `RDM` y la cota de la tasa
libre de riesgo a 240 meses.

## Correcciones de la calibración

Antes de corregir el lazo fiscal, la tasa libre de riesgo global terminaba en 37 %–43 %, los bonos
de países desarrollados entre 33 % y 76 %, y todos los índices cambiarios —salvo USA— se disparaban
por encima de 190.

### 1. Espiral de la tasa libre de riesgo global

| Constante | Antes | Después | Razón |
| --- | ---: | ---: | --- |
| `global.defaultRiskFreeRate` | — | 0.015 | Ancla fija del bono del emisor de reserva. |
| `fiscal.yieldSmoothing` | 0.25 | 0.25 | Se mantiene: la espiral se corrige en el ancla, no bajando la velocidad. |

El bono de cada país converge a `tasaLibre + primas`. Para el emisor de la divisa de reserva, la
tasa libre global persigue su propio bono: con `yieldSmoothing` y
`globalMarkets.riskFreeRateSmoothingMonthly` en 0.25, cualquier prima positiva se retroalimentaba y
la tasa subía mes a mes sin punto fijo. Bajar `yieldSmoothing` a 0.06 solo frenaba la deriva (5.2 %
en `sandbox` y 5.4 % en `historical_2022` a 120 meses), pero seguía siendo un parche y volvía a
crecer en horizontes largos.

La corrección es estructural: el país con `fiscal.isReserveCurrency === true` calcula su bono contra
`config.global.defaultRiskFreeRate` (0.015) más sus primas, en vez de contra la tasa global que él
mismo alimenta. Los demás países siguen usando la tasa global. El valor 0.015 coincide con
`INITIAL_GLOBAL_ENVIRONMENT.globalRiskFreeRate`, así que el comportamiento de Fase 1 —donde la tasa
global era constante— queda intacto, y el contagio financiero se conserva: un estrés fiscal en USA
eleva su bono y la tasa libre, y arrastra los bonos de COL, BRA y MEX.

Con el ancla, la tasa libre termina en 2.0 % en ambos modos a 120 meses y en 2.1 % a 240 meses, sin
deriva. El cálculo se extrajo a `computeGlobalRiskFreeRateMetric` en `globalMarkets.ts` para que
`stepGlobalMarkets` y el cierre de `stepWorld` usen exactamente la misma fórmula, con drivers por
emisor de reserva y las cotas `[riskFreeRateMin, riskFreeRateMax]`.

### 2. Sobre-reacción de la regla de Taylor en Argentina

| Constante | Antes | Después | Razón |
| --- | ---: | ---: | --- |
| `ai.taylorInflationWeight` | 1.5 | 0.5 | Con inflación inicial cercana al 48 %, un peso de 1.5 llevaba la tasa de política de `ARG` por encima del 100 %. El diferencial real enorme atraía capital, apreciaba el índice cambiario de 100 a ~31, convertía el comercio en déficit y agotaba las reservas hacia el mes 72. Un peso de 0.5 produce una tasa cercana al 41 %, compatible con una inflación que baja al 28.7 % sin colapso cambiario y con reservas finales positivas (109.9 MM USD en `sandbox`). |

### 3. Tasa real neutral de la IA

| Constante | Antes | Después | Razón |
| --- | ---: | ---: | --- |
| `ai.neutralRealRate` | 0.02 | 0.005 | La regla monetaria usa `neutralRealRate + inflación + pesoTaylor × brecha`. Con 2 % y un peso de 0.5, Japón —con inflación por debajo de meta y tasa de política ligeramente negativa— recibía una orden de subida en el mes 2, contradiciendo el comportamiento esperado de holgura monetaria. Un neutral real de 0.5 % es defendible para economías desarrolladas de baja inflación y restablece el recorte sin debilitar el ajuste de `ARG`. |

No se modificaron `trade.inflationDriftSensitivity`, los pesos fiscales ni las fórmulas de
`trade.ts` o `ai.ts`. En `fiscal.ts` solo cambió la base del bono para el emisor de reserva, y en
`globalMarkets.ts` y `stepWorld.ts` se unificó el cálculo de la tasa libre para eliminar duplicación.

## Resultados globales (120 meses, seed 42)

| Métrica | `sandbox` | `historical_2022` |
| --- | ---: | ---: |
| PIB mundial inicial | 97 100.0 | 97 100.0 |
| PIB mundial final | 128 306.9 | 127 836.2 |
| CAGR mundial | 2.83 % | 2.79 % |
| Comercio mundial inicial | 18 203.2 | 18 203.2 |
| Comercio mundial final | 23 704.8 | 23 515.4 |
| Comercio / PIB inicial | 18.75 % | 18.75 % |
| Comercio / PIB final | 18.48 % | 18.39 % |
| Petróleo (índice) | 105.1 | 104.8 |
| Tasa libre de riesgo | 2.0 % | 2.0 % |
| Suma de balanzas comerciales netas | 0.00 | 0.00 |

Lectura: el PIB mundial crece dentro del rango objetivo de 1.5 %–3.5 % anual y el comercio lo hace
de forma proporcional (2.7 % anual), sin explotar ni caer a cero. La suma de balanzas netas cierra
en cero porque el comercio bilateral es consistente entre las 13 entidades. La tasa libre de riesgo
se mantiene estable y acotada también a 240 meses (2.1 %), lo que confirma que el lazo sin punto
fijo quedó resuelto.

## Comparativa por país

### Modo `sandbox`

| País | PIB inicial | PIB año 10 | CAGR | Inflación | Deuda/PIB | Bono 10a | T. cambio | Reservas |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| USA | 23 725.7 | 31 862.1 | 2.99 % | 4.9 % | 80.3 % | 2.00 % | 106.2 | 0.0 |
| CHN | 18 201.7 | 23 964.4 | 2.79 % | 3.0 % | 86.2 % | 2.31 % | 108.0 | 4 916.8 |
| JPN | 5 225.9 | 7 029.5 | 3.01 % | 2.6 % | 159.7 % | 2.42 % | 112.3 | 1 083.5 |
| DEU | 4 355.3 | 5 868.3 | 3.03 % | 4.3 % | 70.9 % | 2.43 % | 111.7 | 490.1 |
| GBR | 3 194.6 | 4 305.3 | 3.03 % | 3.8 % | 29.9 % | 2.39 % | 112.9 | 46.0 |
| RUS | 1 829.2 | 2 364.5 | 2.60 % | 6.0 % | 0.0 % | 2.60 % | 99.3 | 1 376.3 |
| BRA | 1 670.7 | 2 113.8 | 2.38 % | 7.8 % | 75.1 % | 2.79 % | 107.4 | 836.9 |
| ESP | 1 461.3 | 1 946.8 | 2.91 % | 5.3 % | 41.7 % | 2.53 % | 110.8 | 527.2 |
| MEX | 1 316.6 | 1 679.2 | 2.46 % | 5.5 % | 25.1 % | 2.55 % | 109.1 | 90.9 |
| SAU | 982.7 | 1 280.7 | 2.68 % | 4.0 % | 42.1 % | 2.40 % | 100.5 | 832.2 |
| ARG | 486.6 | 595.6 | 2.04 % | 28.7 % | 88.5 % | 4.93 % | 95.5 | 109.9 |
| COL | 318.5 | 402.5 | 2.37 % | 5.4 % | 84.2 % | 2.55 % | 114.1 | 76.7 |
| RDM | 34 331.5 | 44 894.1 | 2.72 % | 5.91 % | 80.40 % | 2.60 % | 114.5 | 10 779.7 |

### Modo `historical_2022`

| País | PIB inicial | PIB año 10 | CAGR | Inflación | Deuda/PIB | Bono 10a | T. cambio | Reservas |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| USA | 23 725.7 | 31 828.6 | 2.98 % | 5.1 % | 80.8 % | 2.02 % | 106.7 | 0.0 |
| CHN | 18 201.7 | 23 636.6 | 2.65 % | 3.1 % | 84.8 % | 2.35 % | 108.2 | 4 868.4 |
| JPN | 5 225.9 | 7 014.6 | 2.99 % | 2.8 % | 167.4 % | 2.49 % | 113.0 | 1 001.6 |
| DEU | 4 355.3 | 5 812.1 | 2.93 % | 6.5 % | 85.2 % | 2.69 % | 112.2 | 485.3 |
| GBR | 3 194.6 | 4 289.8 | 2.99 % | 4.0 % | 27.4 % | 2.43 % | 114.4 | 0.0 |
| RUS | 1 829.2 | 2 362.5 | 2.59 % | 6.2 % | 0.0 % | 2.65 % | 109.6 | 1 088.5 |
| BRA | 1 670.7 | 2 112.9 | 2.38 % | 8.0 % | 75.6 % | 2.84 % | 108.0 | 816.4 |
| ESP | 1 461.3 | 1 938.2 | 2.87 % | 6.0 % | 40.5 % | 2.63 % | 112.7 | 467.3 |
| MEX | 1 316.6 | 1 677.6 | 2.45 % | 5.7 % | 21.4 % | 2.60 % | 109.1 | 91.9 |
| SAU | 982.7 | 1 279.7 | 2.68 % | 4.2 % | 42.3 % | 2.45 % | 101.7 | 812.1 |
| ARG | 486.6 | 595.6 | 2.04 % | 28.9 % | 86.8 % | 4.97 % | 96.1 | 103.4 |
| COL | 318.5 | 403.3 | 2.39 % | 5.6 % | 84.5 % | 2.60 % | 115.7 | 70.3 |
| RDM | 34 331.5 | 44 884.7 | 2.72 % | 6.41 % | 81.00 % | 2.67 % | 116.0 | 11 793.9 |

Lectura por arquetipo:

- Los cinco desarrollados (`USA`, `DEU`, `GBR`, `JPN`, `ESP`) crecen entre 2.9 % y 3.0 %, no
  entran en hiperinflación (máximo 6.5 % en `DEU` histórico) ni en quiebra explosiva (deuda máxima
  167.4 % en `JPN`, por debajo del techo de 300 %). Sus bonos se mantienen entre 2.0 % y 2.7 %.
- `ARG` contiene la inflación en 28.7 %–28.9 % frente al 48.4 % inicial, con reservas positivas
  (109.9 y 103.4) y sin colapso cambiario; el índice 95–96 refleja una depreciación moderada real,
  no una apreciación extrema como la del escenario previo.
- Los emergentes muestran trayectorias diferenciadas: `CHN` 2.7 %–2.8 %, `RUS` 2.6 %, `SAU` 2.7 %,
  `MEX` 2.5 %, `BRA` 2.4 %, `COL` 2.4 %. `COL` conserva informalidad de 67 % e infraestructura de
  transporte por debajo de 70; `MEX` mantiene informalidad de 64 %; `RUS` no acumula deuda.
- El `RDM` crece 2.72 % en ambos modos y actúa como amortiguador agregado sin desestabilizar el
  comercio.

## Limitaciones conocidas (diferidas a Fase 3/4)

1. **Canal directo aranceles → PIB sectorial ausente.** `worldContagion.test.ts` documenta como
   limitación esperada (`it.fails`) que subir aranceles de USA y CHN reduce las exportaciones de
   MEX y DEU, pero no reduce su PIB en 24 meses. El arancel afecta volumen y balanza comercial; la
   transmisión a producción sectorial requiere un canal de demanda intermedia que no existe aún.
2. **Reservas de USA en cero.** El déficit comercial estructural de USA no se financia con un
   stock de reservas modelado; el país no necesita reservas para sostener su moneda en el modelo.
   Solo `ARG` tiene el requisito explícito de reservas positivas y lo cumple.
3. **Deuda de RUS en cero.** El ingreso extractivo y un presupuesto bajo generan superávit
   persistente; el modelo no impone un nivel mínimo de deuda ni un mercado de bonos con oferta
   exógena.
4. **Aprobación de `ARG` en cero.** El peso de la inflación en la aprobación castiga de forma
   continua un nivel de 29 %; no hay recuperación política por mejora gradual dentro de la ventana
   de 10 años.
5. **Un único vector de `revenueWeights`.** Persiste la limitación de Fase 1: mantiene solvente a
   USA y deja superávit primario en otras economías. Calibrar por país sigue fuera de alcance.
6. **Una sola tasa libre de riesgo global.** No hay estructura de plazos, primas de liquidez ni
   segmentación por moneda; los bonos nacionales solo difieren por prima de deuda, inflación y
   déficit.
7. **Eventos limitados al catálogo de 2022.** No hay choques endógenos posteriores ni eventos
   aleatorios específicos por país; la estocasticidad afecta petróleo, crecimiento sectorial y
   demanda global (`globalDemandGrowthDelta` / `stochasticDemandDelta`).
8. **Comercio agregado, no por sector.** El comercio bilateral usa participaciones agregadas; no
   modela composición sectorial de exportaciones e importaciones, lo que impide explicar por qué
   un arancel golpea más a un socio que a otro.

## Verificación

- `packages/engine/tests/worldCalibration.test.ts`: 15 tests (7 por modo + 1 de largo horizonte)
  que cubren CAGR mundial y comercial, relación comercio/PIB, tasa libre de riesgo, petróleo,
  bonos, desarrollados, `ARG`, emergentes, `RDM`, estabilidad a 240 meses, determinismo y finitud
  numérica.
- `packages/engine/tests/fiscal.test.ts` incorpora un caso de no-espiral del emisor de reserva y
  `packages/engine/tests/stepWorld.test.ts` verifica los drivers de la tasa libre por emisor.
- `pnpm typecheck`: correcto en engine y CLI.
- `pnpm test`: 374 tests del motor y 23 del CLI, todos pasados.
- Las corridas del CLI mundial (120 meses, seed 42, `sandbox` e `historical_2022`; 240 meses en
  `sandbox`) terminan con 0 errores y métricas dentro de los rangos anteriores.
