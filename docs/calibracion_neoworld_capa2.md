# Calibración NeoWorld — Capa 2 (2000–2200)

**Fecha:** 2026-12-30
**Alcance:** Ola 6, Tarea 6.3 — calibración determinista de 20, 75 y 200 años, integración web/E2E y cierre de Capa 2.
**Motor:** `packages/engine` (TypeScript puro, headless, determinista con semilla inyectada).
**Pruebas automatizadas:** `packages/engine/tests/capa2Calibration.test.ts`, `apps/web/tests/capa2Flow.integration.test.tsx`, `e2e/capa2Hud.spec.ts` y `apps/web/src-tauri/src/lib.rs` (tests Rust).

---

## 1. Metodología

La calibración de Capa 2 ejecuta **un único recorrido determinista de seed 42** de 9 600 ticks (2000-01 → 2200-12, 48 ticks/año) en `capa2Calibration.test.ts`, con checkpoints en los ticks **960 (2020)**, **3 600 (2075)** y **9 600 (2200)**. Esto conserva el rigor de los tres horizontes de forma acumulativa y evita repetir la simulación de 200 años:

- Los 13 actores (12 países jugables + `RDM`) son gobernados por la IA del motor (`stepWorld`), tal como en la calibración de Capa 1.
- En los ticks puntuales en que hace falta, `COL` recibe decisiones explícitas del jugador para (a) orientar su investigación hacia `tech_e2_cyber_datacenters` y (b) iniciar `col_datacenters_orinoquia` en cuanto la tecnología se desbloquea. El resto de ticks `COL` también es gestionado por la IA, de modo que no se altera la estabilidad macroeconómica del escenario.
- Tiempo real de la prueba: **~72 s** para 9 600 ticks en la máquina de trabajo (el test usa `testTimeout` de 180 s).
- Unidades: PIB en **miles de millones de USD constantes** (`billions`, mostrado como MM USD), tasas en decimales en el motor y porcentajes en las tablas, población en millones.
- En cada checkpoint se verifican: finitud completa del `WorldState` (0 `NaN`/`Infinity`), conservación comercial global `|ΣX − ΣM| < 1e-6`, flujos `≥ 0`, diagonal `0`, conservación de acuerdos de recursos estratégicos `< 1e-6`, invariantes políticas/regionales (`Σ populationWeight = 1` y `Σ seatShare = 1` con tolerancia `1e-4`) y cotas de inflación/deuda.

---

## 2. Resultados reales

### 2.1. Resumen global por horizonte

| Horizonte | Tick / año | PIB mundial (MM USD) | CAGR mundial | Comercio mundial (MM USD) | Acuerdos de recursos activos | Acuerdos totales (histórico) | Cierre / estado |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| 20 años | 960 / 2020 | 72 588.7 | 4.05 % | 10 214.0 | 51 | 752 | `milestone_reached` (hito de 10 años) |
| 75 años | 3 600 / 2075 | 2 531 165.8 | 5.96 % | 361 471.5 | 58 | 4 052 | `milestone_reached` (hito de 10 años) |
| 200 años | 9 600 / 2200 | 2.8698e10 | 7.08 % | 3.3735e9 | 36 | 6 908 | `milestone_reached` con `cause = end_of_era_2200` |

**Conservación verificada en los tres checkpoints:** `|ΣX − ΣM| < 1e-6` para el comercio bilateral y `|Σ exportaciones de acuerdos − Σ importaciones de acuerdos| < 1e-6` para cada uno de los 5 recursos estratégicos (`energy`, `critical_minerals`, `semiconductors`, `strategic_food`, `advanced_tech`). Los flujos comerciales son finitos y no negativos, con diagonal nula.

### 2.2. 20 años (960 ticks, 2000–2020, seed 42)

Los 12 países completan hitos de Era I y alcanzan la **Era II**, ninguno se contrae más de `-1.5 %` CAGR (corrección de `COL` y `RUS`), firman acuerdos de recursos estratégicos (`51` activos en 2020) y construyen obras.

| País | PIB 2020 (MM USD) | CAGR 2000–2020 | Inflación final | Deuda/PIB | Era alcanzada | Tecnologías completadas | Obras completadas |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| USA | 27 072.7 | 5.30 % | 1.24 % | 0.00 | 2 | 7 | 0 |
| JPN | 8 669.7 | 3.12 % | -0.00 % | 0.00 | 2 | 7 | 0 |
| DEU | 4 472.7 | 3.58 % | 0.01 % | 0.00 | 2 | 7 | 1 |
| GBR | 4 314.5 | 4.81 % | 0.72 % | 0.00 | 2 | 8 | 0 |
| CHN | 2 395.0 | 3.95 % | 2.99 % | 0.32 | 2 | 9 | 2 |
| ESP | 1 158.8 | 3.06 % | 0.97 % | 0.44 | 2 | 6 | 1 |
| MEX | 1 112.0 | 2.87 % | 7.04 % | 0.60 | 2 | 11 | 0 |
| BRA | 1 069.3 | 2.93 % | 2.59 % | 0.78 | 2 | 8 | 0 |
| ARG | 456.7 | 2.41 % | 0.19 % | 0.54 | 2 | 9 | 0 |
| SAU | 422.9 | 4.92 % | 2.11 % | 0.00 | 2 | 6 | 1 |
| COL | 128.9 | 2.03 % | 6.01 % | 1.31 | 2 | 6 | 4 |
| RUS | 333.8 | 2.70 % | 7.10 % | 0.03 | 2 | 6 | 0 |

### 2.3. 75 años (3 600 ticks, 2000–2075, seed 42)

Transición completa Era I → Era II en los 12 países, inflación y deuda acotadas (`deuda/PIB = 0` en el checkpoint y dentro de `[0, ENGINE_CONFIG.fiscal.maxDebtToGdpRatio]`), y verificación explícita del megaproyecto único de Era II:

- `COL` desbloquea `tech_e2_cyber_datacenters` y se inicia `col_datacenters_orinoquia` (región `col_orinoquia`, `kind = unique_megaproject`).
- En 2075 el megaproyecto figura **completado** (`phase = completed`), con su entrada de Journal asociada.

| País | PIB 2075 (MM USD) | CAGR 2000–2075 | Inflación final | Deuda/PIB | Era alcanzada | Tecnologías completadas | Obras completadas |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| USA | 1 487 940.2 | 6.95 % | 0.67 % | 0.00 | 2 | 19 | 0 |
| JPN | 129 343.9 | 4.52 % | 0.00 % | 0.00 | 2 | 18 | 0 |
| DEU | 131 632.9 | 5.60 % | 0.72 % | 0.00 | 2 | 20 | 1 |
| GBR | 183 857.0 | 6.46 % | 0.28 % | 0.00 | 2 | 28 | 0 |
| CHN | 69 835.1 | 5.69 % | 2.23 % | 0.00 | 2 | 23 | 2 |
| ESP | 24 809.3 | 5.01 % | 0.64 % | 0.00 | 2 | 27 | 1 |
| MEX | 20 167.8 | 4.73 % | 1.07 % | 0.00 | 2 | 32 | 3 |
| BRA | 31 232.4 | 5.41 % | 0.09 % | 0.00 | 2 | 23 | 2 |
| ARG | 13 706.1 | 5.31 % | 1.04 % | 0.00 | 2 | 23 | 0 |
| SAU | 14 914.9 | 6.22 % | 1.66 % | 0.00 | 2 | 17 | 1 |
| COL | 2 181.0 | 4.40 % | 1.85 % | 0.00 | 2 | 27 | 7 |
| RUS | 6 339.9 | 4.75 % | 2.69 % | 0.00 | 2 | 16 | 0 |

### 2.4. Smoke test de 200 años (9 600 ticks, 2000–2200, seed 42)

- **Finitud:** 0 valores `NaN`/`Infinity` en todo el `WorldState` final.
- **Cierre limpio:** `tick = 9600`, `year = 2200`, `gameStatus.cause = "end_of_era_2200"`.
- **Invariantes:** conservación comercial `< 1e-6`, conservación de acuerdos estratégicos `< 1e-6`, `Σ populationWeight = 1` y `Σ seatShare = 1` (`±1e-4`), inflación en `[-0.1, 0.2]` y deuda/PIB en `[0, maxDebtToGdpRatio]` para los 12 países; reservas no negativas y PIB final `> 10 %` del inicial en todos.
- **Tecnología:** 10 países completan las 35 tecnologías del catálogo (Era I + Era II); `SAU` y `RUS` completan 34.

| País | PIB 2200 (MM USD) | CAGR 2000–2200 | Inflación final | Deuda/PIB | Era alcanzada | Tecnologías completadas | Obras completadas |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| USA | 2.32e10 | 7.62 % | 0.15 % | 0.00 | 2 | 35 | 0 |
| JPN | 2.74e8 | 5.64 % | 0.00 % | 0.49 | 2 | 35 | 0 |
| DEU | 6.36e8 | 6.49 % | 0.93 % | 0.00 | 2 | 35 | 1 |
| GBR | 3.03e9 | 7.47 % | 0.38 % | 0.00 | 2 | 35 | 0 |
| CHN | 2.67e8 | 6.39 % | 1.00 % | 0.00 | 2 | 35 | 2 |
| ESP | 8.24e7 | 6.06 % | 0.83 % | 0.00 | 2 | 35 | 1 |
| MEX | 4.84e7 | 5.78 % | 0.08 % | 0.00 | 2 | 35 | 3 |
| BRA | 1.23e8 | 6.31 % | 1.96 % | 0.00 | 2 | 35 | 2 |
| ARG | 7.45e7 | 6.44 % | 1.41 % | 0.00 | 2 | 35 | 0 |
| SAU | 6.86e7 | 6.69 % | 1.46 % | 0.00 | 2 | 34 | 1 |
| COL | 7.31e6 | 5.84 % | 1.50 % | 0.00 | 2 | 35 | 7 |
| RUS | 1.56e7 | 5.80 % | 1.79 % | 0.00 | 2 | 34 | 0 |

**Lectura de calibración:** el crecimiento compuesto de largo horizonte (≈ 6–7 % anual mundial) es el comportamiento del modelo base de Capa 1 bajo el escenario Año 2000; Capa 2 no introduce `NaN`, inflación desbocada ni deuda impagable, y la transición tecnológica Era I → Era II y los megaproyectos únicos se completan dentro de los primeros 75 años. Las diferencias de CAGR entre países reflejan sus arquetipos y la corrección de crisis de la IA.

---

## 3. Integración web y E2E automatizada

- **Integración web (`apps/web/tests/capa2Flow.integration.test.tsx`):** con el motor real en worker (`inMemory`), arranca desde la pantalla de selección con `COL` y recorre `GameHudShell` + `WorldMapGL` + 6 signos vitales, `CityDrawer` → `ProjectBuildModal` (`ProjectBudgetBadge`, pestaña **Megaproyectos Únicos**, inicio de `col_tunel_la_linea` reflejado en `JournalTab` y `RightOutliner`), `TechPanel` con selección de tecnología, `ResourcesPanel` con propuesta y confirmación de acuerdo, clic en `USA` → `DiplomacyPanel` con operación Ciber sin porcentajes de atribución, `EventDecisionModal` con opciones probabilísticas sin spoilers numéricos, y guardado/carga `v2.1.0`.
- **Playwright (`e2e/capa2Hud.spec.ts`):** 2 pruebas (1280×720 y 1920×1080) con **0 peticiones externas** (cualquier URL fuera de `localhost`/`127.0.0.1`, salvo `data:`/`blob:`, falla el test), mapa WebGL ocupando >80 % del viewport sin paneles abiertos, `TopVitalBar` sin desbordes/recortes con tooltip causal visible, `ExpandablePanel` alternando 460 px ↔ 860 px en Ciencia, Recursos, Diplomacia y Buzón sin scroll horizontal ni solapamiento de texto, `CityDrawer`/`ProjectBuildModal` con badge de presupuesto y pestaña de Únicos, y avance de semanas verificando `EventDecisionModal` centrado (o ausencia de solapamientos del HUD).
- **Corrección real detectada por la integración:** `CityDrawer` y `CityIllustration` solo consultaban el catálogo regional de megaproyectos; al existir una obra única en la región (`col_tunel_la_linea`, `col_datacenters_orinoquia`, etc.) el render fallaba. Se corrigió la resolución de definiciones para consultar el catálogo de Obras Únicas (`createDefaultUniqueMegaprojectCatalog`).

---

## 4. Protocolo de Playtest Desktop (Tauri v2)

**Objetivo:** validar la paridad escritorio/web y la experiencia de HUD de Capa 2 en una sesión humana antes de abrir la Capa 3.

**Requisitos:** Node + pnpm, Rust/Cargo y WebView2 en Windows (o WebKitGTK en Linux). El binario de escritorio usa escritura atómica en `$APPDATA/saves` y fallback a IndexedDB fuera de Tauri.

**Comandos:**

```bash
pnpm install
pnpm desktop:dev                        # Tauri v2 en desarrollo (web + escritorio)
pnpm desktop:build                      # empaquetado de escritorio
pnpm typecheck                          # 0 errores
pnpm test                               # engine + CLI + web
pnpm --filter @victoria/web build       # build de producción web
pnpm test:e2e e2e/capa2Hud.spec.ts      # E2E offline y responsive
cargo check --manifest-path apps/web/src-tauri/Cargo.toml
cargo test  --manifest-path apps/web/src-tauri/Cargo.toml --lib
```

**Checklist de sesión (repetir en 1280×720 y 1920×1080):**

1. **Arranque offline:** lanzar `pnpm desktop:dev` (o el binario empaquetado); abrir DevTools/Network y comprobar **0 peticiones externas**. El mapa debe renderizar con cartografía local (Natural Earth 110m), sin tiles ni fuentes remotas.
2. **Selección y HUD:** iniciar partida con `COL` en modo `Sandbox Puro`, semilla reproducible. Verificar `WorldMapGL` ocupando >80 % del viewport sin paneles abiertos, `TopVitalBar` con sus 6 signos vitales (Saldo Fiscal, PIB, Inflación, Estabilidad, Orden, Ciencia) sin desbordes ni recortes y tooltip causal funcional al clicar cada uno.
3. **Paneles expandibles:** abrir Ciencia, Recursos Estratégicos, Diplomacia/Ciber y Buzón. Alternar **Normal (460 px) ↔ Expandido (860 px)**; comprobar que no hay texto solapado, scroll horizontal roto, recortes ni desbordes en 1280×720.
4. **Ciudad y obras:** abrir una ciudad desde el mapa, verificar `CityDrawer` con `ProjectBudgetBadge`; abrir `ProjectBuildModal`, revisar la pestaña **Megaproyectos Únicos** (`col_tunel_la_linea`, `col_superpuerto_cartagena`, `col_datacenters_orinoquia`) y el bloqueo por tecnología de Era II; iniciar una obra y ver su reflejo en `RightOutliner` y `JournalTab`.
5. **Ciencia y recursos:** seleccionar una tecnología en `TechPanel` y comprobar el avance en el outliner; proponer un acuerdo de recurso deficitario en `ResourcesPanel` y ver la evaluación de la IA (factores en español) antes de confirmar.
6. **Diplomacia y Ciber:** clicar un país extranjero en el mapa para abrir `DiplomacyPanel`; revisar relación/confianza; lanzar una operación Ciber y confirmar que solo se muestran etiquetas cualitativas de riesgo (`bajo`, `moderado`, `alto`, `extremo`), sin porcentajes ni pesos.
7. **Eventos sin spoilers:** avanzar semanas hasta un evento interactivo; verificar que `EventDecisionModal` aparece centrado y que las opciones con `outcomes` muestran narrativa + etiqueta cualitativa, sin probabilidades ni deltas numéricos antes de elegir.
8. **Persistencia y determinismo:** guardar en ranura y en autoguardado, reiniciar la app y cargar; comprobar `saveVersion = 2.1.0`, que se conservan obra en curso, acuerdo, investigación y operación Ciber, y que el tick y el estado son idénticos. Verificar también la escritura atómica (sin `.tmp` residuales en `$APPDATA/saves`).
9. **Cierre:** registrar FPS percibido, legibilidad de textos a 1280×720, cualquier solapamiento visual y la impresión cualitativa de Estado de Flujo. Un fallo de red externa, un `NaN` visible, una pérdida de datos al recargar o un spoiler numérico en evento incierto son **No-Go** automáticos.
