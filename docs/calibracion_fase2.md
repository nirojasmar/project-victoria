# Calibración global — Fase 2

Fecha: 2026-12-01
Alcance: Tarea 5.4 del plan de Fase 2. Se ajustaron únicamente constantes de
`packages/engine/src/config/constants.ts`; no se añadió lógica por país ni se modificaron las
fórmulas de `src/systems/`. El objetivo es que las 12 economías jugables y el Resto del Mundo
(`RDM`) evolucionen de forma conjunta y plausible durante 120 meses en los modos `sandbox` e
`historical_2022`.

## Metodología

Se ejecutó el CLI mundial sin intervención durante 120 meses con `seed = 42`:

```bash
pnpm sim -- --world --months 120 --seed 42
pnpm sim -- --world --months 120 --seed 42 --mode historical_2022
```

El modo `sandbox` parte de los perfiles de 2022 sin catálogo de eventos. El modo
`historical_2022` carga `packages/data/events_2022.json` y aplica los ocho eventos históricos de
2022. PIB y comercio en miles de millones USD; tasas e índices en porcentaje salvo el índice
cambiario, que es una base 100 relativa al inicio. Las reservas se inspeccionaron con un script
temporal sobre `createInitialWorldState` + `stepWorld` con la misma semilla, porque el resumen del
CLI no las exporta.

La verificación automatizada vive en `packages/engine/tests/worldCalibration.test.ts`: corre ambos
modos con estocasticidad desactivada para que las aserciones sean deterministas y comprueba PIB
mundial, comercio, tasa libre de riesgo, petróleo, deuda e inflación de los países desarrollados,
reservas de `ARG`, diferenciación de los emergentes y estabilidad del `RDM`.

## Correcciones de la calibración

Las tres constantes siguientes explican los desvíos observados en la primera corrida mundial. Antes
de ajustarlas, la tasa libre de riesgo global terminaba en 37 %–43 %, los bonos de países
desarrollados entre 33 % y 76 %, y todos los índices cambiarios —salvo USA— se disparaban por encima
de 190.

### 1. Espiral de la tasa libre de riesgo global

| Constante | Antes | Después | Razón |
| --- | ---: | ---: | --- |
| `fiscal.yieldSmoothing` | 0.25 | 0.06 | El bono de cada país converge a `tasaLibre + primas`. La tasa libre, a su vez, persigue el promedio ponderado de esos bonos con `globalMarkets.riskFreeRateSmoothingMonthly = 0.25`. Con ambas velocidades en 0.25, cualquier prima positiva se retroalimenta: la tasa libre sube mes a mes sin ancla y arrastra a todos los bonos. Bajar la velocidad del bono a 0.06 rompe la espiral, mantiene el contagio financiero y deja la tasa libre en 5.2 % (sandbox) y 5.4 % (historical), un nivel plausible para 2026. |

Con `yieldSmoothing = 0.25` la tasa libre de riesgo de USA y la de sus socios se separaba muy
poco, pero ambas crecían sin límite. El test de contagio financiero de `worldContagion.test.ts`
sigue pasando: un estrés fiscal en USA eleva la tasa libre y los bonos de USA, COL, BRA y MEX.
Valores por debajo de 0.06 hacían que el test de monotonía de rating de `fiscal.test.ts` dejara de
distinguir dos niveles de deuda en un solo mes; 0.06 es el mínimo verificado que mantiene ambas
propiedades.

### 2. Sobre-reacción de la regla de Taylor en Argentina

| Constante | Antes | Después | Razón |
| --- | ---: | ---: | --- |
| `ai.taylorInflationWeight` | 1.5 | 0.5 | Con inflación inicial cercana al 48 %, un peso de 1.5 llevaba la tasa de política de `ARG` por encima del 100 %. El diferencial real enorme atraía capital, apreciaba el índice cambiario de 100 a ~31, convertía el comercio en déficit y agotaba las reservas hacia el mes 72. Un peso de 0.5 produce una tasa cercana al 41 %, compatible con una inflación que baja al 28.7 % sin colapso cambiario y con reservas finales positivas (111.4 MM USD en `sandbox`). |

### 3. Tasa real neutral de la IA

| Constante | Antes | Después | Razón |
| --- | ---: | ---: | --- |
| `ai.neutralRealRate` | 0.02 | 0.005 | La regla monetaria usa `neutralRealRate + inflación + pesoTaylor × brecha`. Con 2 % y un peso de 0.5, Japón —con inflación por debajo de meta y tasa de política ligeramente negativa— recibía una orden de subida en el mes 2, contradiciendo el comportamiento esperado de holgura monetaria. Un neutral real de 0.5 % es defendible para economías desarrolladas de baja inflación y restablece el recorte sin debilitar el ajuste de `ARG`. |

No se modificaron `trade.inflationDriftSensitivity`, los pesos fiscales ni las fórmulas de
`globalMarkets.ts`, `fiscal.ts`, `trade.ts` o `ai.ts`.

## Resultados globales (120 meses, seed 42)

| Métrica | `sandbox` | `historical_2022` |
| --- | ---: | ---: |
| PIB mundial inicial | 97 100.0 | 97 100.0 |
| PIB mundial final | 128 246.4 | 127 790.2 |
| CAGR mundial | 2.82 % | 2.78 % |
| Comercio mundial inicial | 18 203.2 | 18 203.2 |
| Comercio mundial final | 23 740.6 | 23 579.4 |
| Comercio / PIB inicial | 18.75 % | 18.75 % |
| Comercio / PIB final | 18.51 % | 18.45 % |
| Petróleo (índice) | 105.1 | 104.9 |
| Tasa libre de riesgo | 5.2 % | 5.4 % |
| Suma de balanzas comerciales netas | 0.00 | 0.00 |

Lectura: el PIB mundial crece dentro del rango objetivo de 1.5 %–3.5 % anual y el comercio lo hace
de forma proporcional (2.7 % anual), sin explotar ni caer a cero. La suma de balanzas netas cierra
en cero porque el comercio bilateral es consistente entre las 13 entidades.

## Comparativa por país

### Modo `sandbox`

| País | PIB inicial | PIB año 10 | CAGR | Inflación | Deuda/PIB | Bono 10a | T. cambio | Reservas |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| USA | 23 725.7 | 31 859.1 | 2.99 % | 4.9 % | 100.6 % | 5.24 % | 107.2 | 0.0 |
| CHN | 18 201.7 | 23 948.4 | 2.78 % | 3.0 % | 91.4 % | 5.01 % | 119.2 | 4 943.1 |
| JPN | 5 225.9 | 7 027.8 | 3.01 % | 2.6 % | 195.6 % | 5.25 % | 124.1 | 1 082.4 |
| DEU | 4 355.3 | 5 866.1 | 3.02 % | 4.3 % | 76.2 % | 5.14 % | 123.0 | 510.5 |
| GBR | 3 194.6 | 4 303.5 | 3.02 % | 3.8 % | 34.1 % | 5.09 % | 125.6 | 138.3 |
| RUS | 1 829.2 | 2 362.0 | 2.59 % | 6.0 % | 0.0 % | 5.32 % | 109.6 | 1 379.7 |
| BRA | 1 670.7 | 2 109.5 | 2.36 % | 7.8 % | 79.1 % | 5.52 % | 118.5 | 846.5 |
| ESP | 1 461.3 | 1 946.2 | 2.91 % | 5.3 % | 46.2 % | 5.22 % | 122.1 | 532.7 |
| MEX | 1 316.6 | 1 677.8 | 2.45 % | 5.5 % | 31.7 % | 5.27 % | 119.5 | 108.5 |
| SAU | 982.7 | 1 279.7 | 2.68 % | 4.0 % | 46.4 % | 5.10 % | 110.9 | 834.0 |
| ARG | 486.6 | 595.2 | 2.04 % | 28.7 % | 86.4 % | 7.81 % | 105.5 | 111.4 |
| COL | 318.5 | 401.5 | 2.34 % | 5.5 % | 92.7 % | 5.26 % | 125.2 | 84.3 |
| RDM | 34 331.5 | 44 869.7 | 2.71 % | — | — | — | — | 10 939.7 |

### Modo `historical_2022`

| País | PIB inicial | PIB año 10 | CAGR | Inflación | Deuda/PIB | Bono 10a | T. cambio | Reservas |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| USA | 23 725.7 | 31 824.6 | 2.98 % | 5.1 % | 102.3 % | 5.46 % | 107.8 | 0.0 |
| CHN | 18 201.7 | 23 620.2 | 2.64 % | 3.2 % | 91.4 % | 5.22 % | 120.2 | 4 900.1 |
| JPN | 5 225.9 | 7 015.3 | 2.99 % | 2.8 % | 209.8 % | 5.52 % | 125.7 | 1 000.8 |
| DEU | 4 355.3 | 5 813.0 | 2.93 % | 6.5 % | 92.3 % | 5.61 % | 124.9 | 479.3 |
| GBR | 3 194.6 | 4 287.9 | 2.99 % | 4.1 % | 35.5 % | 5.30 % | 129.1 | 79.5 |
| RUS | 1 829.2 | 2 359.8 | 2.58 % | 6.2 % | 0.0 % | 5.54 % | 122.1 | 1 084.9 |
| BRA | 1 670.7 | 2 109.8 | 2.36 % | 8.1 % | 79.3 % | 5.74 % | 119.9 | 825.4 |
| ESP | 1 461.3 | 1 938.4 | 2.87 % | 6.1 % | 48.2 % | 5.50 % | 124.9 | 473.0 |
| MEX | 1 316.6 | 1 676.2 | 2.44 % | 5.7 % | 27.9 % | 5.48 % | 120.2 | 110.6 |
| SAU | 982.7 | 1 278.7 | 2.67 % | 4.2 % | 46.9 % | 5.32 % | 112.9 | 814.3 |
| ARG | 486.6 | 595.1 | 2.03 % | 29.0 % | 89.2 % | 8.03 % | 106.8 | 105.0 |
| COL | 318.5 | 402.3 | 2.36 % | 5.7 % | 93.5 % | 5.48 % | 127.5 | 78.5 |
| RDM | 34 331.5 | 44 868.8 | 2.71 % | — | — | — | — | 11 968.6 |

Lectura por arquetipo:

- Los cinco desarrollados (`USA`, `DEU`, `GBR`, `JPN`, `ESP`) crecen entre 2.9 % y 3.0 %, no
  entran en hiperinflación (máximo 6.5 % en `DEU` histórico) ni en quiebra explosiva (deuda máxima
  209.8 % en `JPN`, por debajo del techo de 300 %). Sus bonos se mantienen entre 5.1 % y 5.6 %.
- `ARG` contiene la inflación en 28.7 %–29.0 % frente al 48.4 % inicial, con reservas positivas y
  sin colapso cambiario; el índice 105–107 refleja una depreciación moderada real, no una
  apreciación extrema como la del escenario previo.
- Los emergentes muestran trayectorias diferenciadas: `CHN` 2.6 %–2.8 %, `RUS` 2.6 %, `SAU` 2.7 %,
  `MEX` 2.4 %, `BRA` 2.4 %, `COL` 2.3 %. `COL` conserva informalidad de 67 % e infraestructura de
  transporte por debajo de 70; `MEX` mantiene informalidad de 64 %; `RUS` no acumula deuda.
- El `RDM` crece 2.71 % en ambos modos y actúa como amortiguador agregado sin desestabilizar el
  comercio.

## Limitaciones conocidas (diferidas a Fase 3/4)

1. **Canal directo aranceles → PIB sectorial ausente.** `worldContagion.test.ts` documenta como
   limitación esperada (`test.fails`) que subir aranceles de USA y CHN reduce las exportaciones de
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
   aleatorios específicos por país; la estocasticidad solo afecta petróleo y crecimiento sectorial.
8. **Comercio agregado, no por sector.** El comercio bilateral usa participaciones agregadas; no
   modela composición sectorial de exportaciones e importaciones, lo que impide explicar por qué
   un arancel golpea más a un socio que a otro.

## Verificación

- `packages/engine/tests/worldCalibration.test.ts`: 14 tests (7 por modo) que cubren CAGR mundial
  y comercial, relación comercio/PIB, tasa libre de riesgo, petróleo, bonos, desarrollados, `ARG`,
  emergentes, `RDM`, determinismo y finitud numérica.
- `pnpm typecheck`: correcto en engine y CLI.
- `pnpm test`: 371 tests del motor y 22 del CLI, todos pasados.
- Ambas corridas del CLI mundial (120 meses, seed 42, `sandbox` e `historical_2022`) terminan con
  0 errores y métricas dentro de los rangos anteriores.
