# Calibración semanal — Fase 3.5

Fecha: 2026-12-07
Alcance: cierre de la Fase 3.5 (v0.2 Jugable). Se documentan los resultados reales del motor con
calendario semanal (**480 ticks = 120 meses = 10 años**) y las limitaciones observadas. No se
introducen reglas económicas nuevas en esta tarea: la referencia se obtiene ejecutando el CLI y los
tests de calibración existentes.

## Metodología

El calendario usa 4 semanas por mes y 48 ticks por año. Por tanto, la partida completa del MVP
(2022–2032) son 480 ticks semanales. Las simulaciones se ejecutaron con `seed = 42`, sin
intervención del jugador salvo donde se indica:

```bash
pnpm sim -- --world --player COL --weeks 480 --seed 42
pnpm sim -- --world --weeks 480 --seed 42
pnpm sim -- --country COL --weeks 480 --seed 42
```

`--weeks` es el horizonte principal del CLI (480 por defecto). `--months` sigue disponible como
alias retrocompatible y se convierte a semanas (`months × 4`). `--difficulty` acepta `easy`,
`standard` y `hard`; las corridas de referencia usan la dificultad estándar.

PIB y comercio están en miles de millones USD. Inflación, desempleo, informalidad, deuda/PIB,
aprobación y tasas se muestran en porcentaje. El índice de tipo de cambio es una base 100 relativa
al inicio. El petróleo es un índice de precio.

La verificación automatizada vive en `packages/engine/tests/worldCalibration.test.ts`,
`worldInvariants.test.ts` y `worldContagion.test.ts`: 480 ticks sin `NaN` ni `Infinity`,
conservación del comercio por debajo de `1e-6`, determinismo con la misma semilla y estabilidad de
la tasa libre de riesgo. Los tests de la web añaden una simulación de 120 meses desde el worker y
el guardado/carga semanal determinista.

## Resultado mundial (480 ticks, seed 42)

| Métrica | Mundo con jugador COL | Mundo sin jugador |
| --- | ---: | ---: |
| PIB mundial inicial | 97 100.0 | 97 100.0 |
| PIB mundial final | 124 442.9 | 124 428.4 |
| CAGR mundial | 2.5 % | 2.5 % |
| Comercio mundial inicial | 18 203.2 | 18 203.2 |
| Comercio mundial final | 22 615.9 | 22 611.4 |
| Petróleo (índice final) | 107.5 | 107.5 |
| Tasa libre de riesgo final | 2.0 % | 2.0 % |
| Suma de balanzas comerciales | 0.00 | 0.00 |

Lectura: el PIB mundial crece dentro del rango objetivo de 1.5 %–3.5 % anual y el comercio lo hace
de forma proporcional, sin explotar ni caer a cero. La conservación comercial se mantiene y la tasa
libre de riesgo queda estable en el ancla del 2.0 %.

### Comparativa por país (mundo con jugador COL)

| País | PIB inicial | PIB año 10 | CAGR | Notas |
| --- | ---: | ---: | ---: | --- |
| USA | 23 725.7 | 31 301.1 | 2.8 % | Deuda/PIB 83.8 %. |
| CHN | 18 201.7 | 21 853.2 | 1.8 % | Crecimiento moderado. |
| JPN | 5 225.9 | 6 655.7 | 2.4 % | Deuda/PIB 173.5 %. |
| DEU | 4 355.3 | 5 671.5 | 2.7 % | Sin hiperinflación. |
| GBR | 3 194.6 | 4 349.6 | 3.1 % | Dentro del rango. |
| RUS | 1 829.2 | 2 100.6 | 1.4 % | Próximo al límite inferior. |
| BRA | 1 670.7 | 1 973.8 | 1.7 % | Crecimiento bajo. |
| ESP | 1 461.3 | 1 869.8 | 2.5 % | Estable. |
| MEX | 1 316.6 | 1 627.6 | 2.1 % | Estable. |
| SAU | 982.7 | 1 253.6 | 2.5 % | Estable. |
| ARG | 486.6 | 269.9 | −5.7 % | Inflación 29.6 % y deuda 133.5 %; contracción persistente. |
| COL | 318.5 | 305.4 | −0.4 % | Jugador sin decisiones: inflación 4.2 %, desempleo 18.4 %, informalidad 68.9 %, deuda/PIB 119.5 %, bono 2.4 %, tipo de cambio 104.9 y aprobación 0.0 %. |

Sin jugador, Colombia termina en 295.3 (−0.8 % anual), con inflación 5.5 %, desempleo 18.3 %,
deuda/PIB 114.5 % y aprobación 0.0 %. La diferencia frente a la corrida con jugador confirma que
la partida responde a la presencia del jugador y no a una trayectoria fija.

## Resultado de un solo país (480 ticks, seed 42)

`--country COL` aísla la economía del comercio mundial y sirve como referencia del motor nacional:

| Año | PIB | Crecimiento | Inflación | Desempleo | Informalidad | Deuda/PIB | Bono 10a | Aprobación |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2022 | 318.5 | 1.3 % | 3.5 % | 13.8 % | 63.2 % | 64.4 % | 9.9 % | 24.0 % |
| 2032 | 358.8 | 1.1 % | 2.6 % | 17.5 % | 69.2 % | 96.9 % | 1.8 % | 21.7 % |

Los tres drivers principales del último tick explican el crecimiento base con **+0.17 MM USD**,
mientras el conflicto armado resta **−0.04 MM USD** y el clima de inversión **−0.03 MM USD**. En
inflación, la inercia, el freno y los costos quedan en **0.00 pp** en el último tick, señal de que
la serie se estabiliza al final del horizonte.

## Lectura y limitaciones

- **Colombia es un caso de estrés, no un país “fácil”.** El conflicto interno y el clima de
  inversión restan crecimiento; sin decisiones, la deuda sube y la aprobación se mantiene en cero.
  Es el comportamiento esperado del escenario, no un fallo de los invariantes.
- **Argentina sigue siendo el caso más extremo.** La inflación se contiene respecto de Fase 2,
  pero la economía se contrae y la deuda supera el 130 % del PIB en el modo mundial.
- **La dificultad cambia el punto de partida, no las fórmulas.** Los presets `easy`, `standard` y
  `hard` ajustan parámetros de juego; la calibración de referencia usa `standard`.
- **La corrida de un país no es comparable uno a uno con la mundial.** El modo `--country` no
  incluye comercio bilateral, contagio ni decisiones de la IA de otros países.
- **El horizonte de 10 años se mantiene finito y determinista**, pero las trayectorias no son
  pronósticos: son el resultado del modelo con seed 42 y deben revisarse al cambiar coeficientes.
