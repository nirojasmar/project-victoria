# Project Victoria — NeoWorld Capa 2 (Escritorio, Mapa WebGL, HUD y Geopolítica)

Project Victoria es un simulador macroeconómico y de gestión estatal. **NeoWorld Capa 2** amplía el graybox jugable del **Escenario Año 2000** con escritorio nativo Tauri v2, mapa cartográfico WebGL 100 % offline, HUD perimetral, Megaproyectos Únicos, tecnología híbrida, recursos estratégicos, diplomacia bilateral y operaciones Ciber. El jugador dirige uno de 12 países reales desde enero de 2000 con un horizonte de **200 años (2000–2200, 9 600 ticks semanales)**, tomando decisiones discretas con costos, demoras, incertidumbre honesta y efectos en cadena.

## Escenario y alcance de Capa 2

- **Año inicial y horizonte:** 2000 (48 ticks semanales por año) → 2200, con cierre de era (`end_of_era_2200`) al tick 9 600.
- **12 países jugables:** Argentina, Brasil, China, Colombia, Alemania, España, Reino Unido, Japón, México, Rusia, Arabia Saudí y Estados Unidos, más **Resto del Mundo (RdM)** como entidad residual no jugable. Perfiles en [`packages/data/countries/`](packages/data/countries/).
- **Plataforma Tauri v2 + Web:** misma app en escritorio y navegador; persistencia atómica en `$APPDATA/saves` vía comandos Rust y fallback a `IndexedDbSaveAdapter`. Guardado `v2.1.0` con migración limpia desde `2.0.0`.
- **Mapa WebGL offline:** `WorldMapGL` con MapLibre + Natural Earth 110m local (`packages/data/geo/world_110m.topo.json`), sin tiles, fuentes ni API remotas; 4 lentes (construcción, recursos, diplomacia/Ciber y ranking), arcos geodésicos y marcadores regionales con LOD.
- **HUD perimetral:** `GameHudShell`, `TopVitalBar` con 6 signos vitales y desglose causal, `LeftIconDock`, `RightOutliner`, `AlertBubbles`, `BottomLensesBar`, `ExpandablePanel` (460 px ↔ 860 px con `@container`) y `EventDecisionModal` centrado.
- **Megaproyectos:** proyectos regionales repetibles separados de **28 Megaproyectos Únicos** (`max = 1` global) ligados a país, región, tecnología/ley y Journal; presupuesto de obras visible con `ProjectBudgetBadge`.
- **Tecnología híbrida:** 35 tecnologías en 3 ramas (`economy_industry`, `society_state`, `cyber_defense`) y 2 eras, con hitos troncales, cartas emergentes deterministas y desbloqueos reales (leyes, megaproyectos únicos, operaciones Ciber y efectos pasivos).
- **Recursos estratégicos:** 5 recursos (`energy`, `critical_minerals`, `semiconductors`, `strategic_food`, `advanced_tech`) con acuerdos bilaterales, embargos y conservación estricta de flujos.
- **Diplomacia y Ciber:** relaciones bilaterales explicables, misiones, alianzas, embargos, vasallaje/independencia, y operaciones Ciber con riesgo cualitativo, atribución y consecuencias diplomáticas.
- **Eventos e incertidumbre honesta:** opciones con `outcomes` probabilísticos muestran solo narrativa y etiqueta cualitativa de riesgo (`riskLabel`), sin porcentajes, pesos ni deltas numéricos antes de elegir.
- **Base de Capa 1 conservada:** economía explicable, controles discretos sin sliders continuos, regiones/ciudades con Tier 1–5, reformas macro, política v2, gabinete v2, comercio bilateral conservativo (`|ΣX − ΣM| < 1e-6`), Journal, Buzón, crisis y derrota.

## Enfoque técnico

- **Monorepo con pnpm workspaces:** `packages/data`, `packages/engine`, `apps/cli` y `apps/web` (incluye `apps/web/src-tauri`).
- **Motor 100% headless y determinista:** sin `Math.random` ni `Date.now`; aleatoriedad con semilla inyectada. Constantes calibrables centralizadas en `ENGINE_CONFIG` (`packages/engine/src/config/constants.ts`).
- **Diseño data-driven:** países, regiones, recursos, tecnologías, megaproyectos únicos, reformas, gabinete y eventos viven en `packages/data`, sin lógica por país codificada en el motor.
- **UI sin fórmulas:** React + Vite consume el motor desde un Web Worker y solo renderiza estado y despacha acciones; el cálculo causal, presupuestos y evaluaciones viven en `@victoria/engine`.
- **Validación y pruebas:** Zod estricto, Vitest (unitarias, invariantes, determinismo, calibración 20/75/200 años, integración web) y Playwright E2E (1280×720 y 1920×1080, 0 peticiones externas).

## Estado actual

**NeoWorld Capa 2 — Olas 0–6 completadas.** El motor implementa el escenario Año 2000 con Capa 2 completa, el HUD y mapa offline están integrados, y la calibración determinista de 20, 75 y 200 años más la integración web/E2E están verificadas.

- **Calibración Capa 2:** resultados reales de 20/75/200 años, transición Era I → Era II, verificación de `col_datacenters_orinoquia`, conservación comercial y de acuerdos, y Protocolo de Playtest Desktop (Tauri v2) en [Calibración NeoWorld Capa 2](docs/calibracion_neoworld_capa2.md).
- **Calibración Capa 1:** [Calibración NeoWorld Capa 1](docs/calibracion_neoworld_capa1.md).
- **Seguimiento:** [docs/progress.md](docs/progress.md).

### Cómo ejecutarlo

```bash
pnpm install

# Escritorio Tauri v2 y navegador
pnpm desktop:dev        # Tauri v2 en desarrollo
pnpm desktop:build      # empaquetado de escritorio
pnpm dev                # dashboard web en http://localhost:5173

# Verificación
pnpm typecheck
pnpm test
pnpm --filter @victoria/web build
pnpm test:e2e e2e/capa2Hud.spec.ts
cargo check --manifest-path apps/web/src-tauri/Cargo.toml
cargo test  --manifest-path apps/web/src-tauri/Cargo.toml --lib

# Simulación mundial (Escenario Año 2000, seed 42)
pnpm sim -- --world --weeks 960 --seed 42
pnpm sim -- --world --weeks 9600 --seed 42
pnpm sim -- --world --player COL --weeks 480 --seed 42
pnpm sim -- --world --weeks 960 --seed 42 --csv mundo.csv
pnpm sim -- --world --weeks 960 --seed 42 --json mundo.json
```

Países disponibles: `ARG`, `BRA`, `CHN`, `COL`, `DEU`, `ESP`, `GBR`, `JPN`, `MEX`, `RUS`, `SAU` y `USA` (más `RDM` en el mundo). Flags del CLI: `--world`, `--country`, `--player`, `--weeks` (por defecto 480), `--months` (alias retrocompatible), `--mode` (`sandbox` | `historical_2022`), `--difficulty` (`easy` | `standard` | `hard`), `--seed` (por defecto 42), `--csv`, `--json` y `--help`.

### Dashboard y escritorio

`pnpm dev` levanta `@victoria/web` y `pnpm desktop:dev` abre la app Tauri v2. La UI permite elegir país, avanzar el reloj semanal, consultar KPIs con desglose causal, gestionar presupuesto/decisiones discretas, Ciencia, Recursos Estratégicos, Diplomacia/Ciber, Congreso de reformas, Gabinete, comercio, eventos y Buzón, Journal/seguridad, megaproyectos regionales y únicos, y guardar/cargar partidas `v2.1.0` (atomicidad en `$APPDATA/saves` en Tauri o IndexedDB en navegador). Para añadir un país jugable basta con un JSON en [`packages/data/countries/`](packages/data/countries/) y registrarlo en [`packages/data/src/index.ts`](packages/data/src/index.ts), sin tocar React ni el motor.

## Hoja de ruta

1. **Cimientos y datos** (completada): modelo económico, esquemas y perfiles 2022.
2. **Motor headless para un país** (completada): tick semanal, sistemas económicos y CLI.
3. **Mundo interconectado e IA** (completada): comercio bilateral, mercados globales, eventos e IA económica.
4. **Dashboard MVP v0.1** (completada): selección de país, KPIs, causalidad, gráficas y persistencia.
5. **Jugabilidad semanal y onboarding v0.2.x** (completada): crisis, Journal, Buzón, tutorial, persistencia escalable.
6. **Profundidad socioeconómica y política v0.3** (completada): 8 recursos, Congreso de reformas, Gabinete IA v1, calibración a 480 semanas.
7. **NeoWorld Capa 1 — Core Graybox** (completada): Escenario Año 2000, horizonte 2000–2200, regiones/ciudades, megaproyectos, controles discretos, reformas macro, política v2, gabinete v2 y calibración de 20/200 años.
8. **NeoWorld Capa 2 — Escritorio, Mapa WebGL, HUD, Geopolítica y Ciencia** (completada, Olas 0–6): Tauri v2, mapa offline, HUD perimetral, 28 Megaproyectos Únicos, 35 tecnologías en 2 eras, 5 recursos estratégicos, diplomacia/Ciber, eventos sin spoilers y calibración 20/75/200 años.
9. **Capa 3+** (no iniciada): guerras por teatros, diseño modular, MAD/ONU, Eras III–IV y expansión global según el GDD.

## Documentos de referencia

- [Calibración NeoWorld Capa 2 y Protocolo de Playtest Desktop](docs/calibracion_neoworld_capa2.md)
- [Calibración NeoWorld Capa 1 y Protocolo de Playtest Graybox](docs/calibracion_neoworld_capa1.md)
- [Seguimiento del progreso](docs/progress.md)
- Guías de diseño del plan activo (no versionadas): `docs/plans/neoworld_gdd.md`, `docs/plans/diseno_capa_1_neoworld.md`, `docs/plans/plan_de_ejecucion_capa_1.md`, `docs/plans/plan_de_ejecucion_capa_2.md`.
- Calibraciones históricas del prototipo 2022 (rama `main`): `docs/calibracion_fase1.md`, `docs/calibracion_fase2.md`, `docs/calibracion_fase3_5.md`, `docs/calibracion_fase4.md`.
