# Project Victoria — NeoWorld Capa 1 (Core Graybox)

Project Victoria es un simulador macroeconómico y de gestión estatal. **NeoWorld Capa 1** es el graybox jugable del **Escenario Año 2000**: el jugador dirige uno de 12 países reales desde enero de 2000 con un horizonte de **200 años (2000–2200, 9 600 ticks semanales)**, tomando decisiones discretas con costos, demoras y efectos en cadena.

El objetivo del graybox es validar el **Estado de Flujo** antes de abrir Capa 2: relojes en paralelo (corto, mediano y largo plazo), *trade-offs* memorables, progreso tangible en el mundo y causalidad comprensible. La economía se explica; no es una caja negra.

## Escenario y alcance de Capa 1

- **Año inicial:** 2000 (48 ticks semanales por año).
- **Horizonte:** 2000–2200, con cierre de era (`end_of_era_2200`) al tick 9 600.
- **12 países jugables:** Argentina, Brasil, China, Colombia, Alemania, España, Reino Unido, Japón, México, Rusia, Arabia Saudí y Estados Unidos, más **Resto del Mundo (RdM)** como entidad residual no jugable. Perfiles en [`packages/data/countries/`](packages/data/countries/).
- **Arquitectura headless:** motor TypeScript puro en `packages/engine`, sin DOM ni acceso a disco en `core/`/`systems/`, estado inmutable, funciones puras y RNG inyectado determinista. CLI en `apps/cli` y dashboard React/Vite en `apps/web`.
- **Controles discretos, sin sliders continuos en economía:** niveles de presupuesto (`austerity`, `maintenance`, `expansion`, `national_priority`), postura monetaria, postura comercial, nivel impositivo y acciones discretas de legislatura/gabinete.
- **Mapa 2D y agregación Ciudad → País:** regiones con coordenadas, rasgos, orden regional, desarrollo privado y nivel urbano **`Tier 1..5`**; la economía nacional agrega regiones/ciudades.
- **Megaproyectos:** proyectos por región con duración, costo, mantenimiento y efectos (p. ej. `territorial_control_center` en zonas de conflicto, corredores ferroviarios, puertos, plantas de energía, hubs tecnológicos).
- **Reformas macro y política v2:** Congreso de reformas macro, concesiones y sobornos, ciclos electorales, regímenes políticos y riesgo de guerra civil.
- **Gabinete v2:** 4 carteras ministeriales con mandatos, competencia, integridad, delegación de políticas discretas y escándalos.
- **Narrativa Año 2000:** arcos icónicos y cadenas sistémicas con *Buzón*, eventos interactivos, *Journal*, crisis y derrota.
- **Mundo interconectado:** comercio bilateral conservativo (`|ΣX − ΣM| < 1e-6`, flujos ≥ 0, diagonal 0), mercados globales endógenos (petróleo, demanda, tasa libre de riesgo), IA por reglas para países no jugados y eventos.

## Enfoque técnico

- **Monorepo con pnpm workspaces:** `packages/data`, `packages/engine`, `apps/cli` y `apps/web`.
- **Motor 100% headless y determinista:** sin `Math.random` ni `Date.now`; aleatoriedad con semilla inyectada. Constantes calibrables centralizadas en `ENGINE_CONFIG` (`packages/engine/src/config/constants.ts`).
- **Datos en JSON:** los países, regiones, recursos, reformas, gabinete y eventos viven en `packages/data`, sin lógica por país codificada en el motor.
- **Validación con Zod y pruebas con Vitest:** invariantes numéricas, conservación comercial, finitud, determinismo, estrés y calibración de largo horizonte.
- **UI desacoplada:** React + Vite consume el motor desde un Web Worker; la interfaz presenta estado y explicaciones causales, sin fórmulas económicas.

## Estado actual

**NeoWorld Capa 1 (Core Graybox) — Olas 0–5 completadas; Playtest Gate pendiente.** El motor ya implementa el escenario Año 2000, regiones/ciudades, megaproyectos, controles discretos, reformas macro, política v2, gabinete v2, `stepWorld` v2 y el horizonte 2000–2200. La línea base del prototipo anterior (2022) permanece congelada en `main`.

- **Calibración de largo horizonte:** 20 años (960 ticks) y resistencia de 200 años (9 600 ticks, seed 42) sin `NaN`/`Infinity`, con conservación comercial exacta e invariantes de elecciones y regiones. Resultados reales, corrección de deriva inflacionaria y divergencias conocidas en [Calibración NeoWorld Capa 1](docs/calibracion_neoworld_capa1.md).
- **Playtest Graybox:** protocolo y checklist de Estado de Flujo (Tynan Sylvester) con criterios Go/No-Go para abrir Capa 2 en [Calibración NeoWorld Capa 1 §4](docs/calibracion_neoworld_capa1.md).
- **Seguimiento:** [docs/progress.md](docs/progress.md).

### Cómo ejecutarlo

```bash
pnpm install

# Verificación
pnpm typecheck
pnpm --filter @victoria/engine test        # incluye neoworldCalibration.test.ts (960 y 9 600 ticks)
pnpm --filter @victoria/web build
pnpm test

# Simulación mundial de 20 años (Escenario Año 2000, seed 42)
pnpm sim -- --world --weeks 960 --seed 42

# Simulación mundial de 200 años (9 600 ticks, 2000–2200)
pnpm sim -- --world --weeks 9600 --seed 42

# Jugar un país concreto / exportar
pnpm sim -- --world --player COL --weeks 480 --seed 42
pnpm sim -- --world --weeks 960 --seed 42 --csv mundo.csv
pnpm sim -- --world --weeks 960 --seed 42 --json mundo.json

# Dashboard en http://localhost:5173
pnpm dev
```

Países disponibles: `ARG`, `BRA`, `CHN`, `COL`, `DEU`, `ESP`, `GBR`, `JPN`, `MEX`, `RUS`, `SAU` y `USA` (más `RDM` en el mundo). Flags del CLI: `--world`, `--country`, `--player`, `--weeks` (por defecto 480), `--months` (alias retrocompatible), `--mode` (`sandbox` | `historical_2022`), `--difficulty` (`easy` | `standard` | `hard`), `--seed` (por defecto 42), `--csv`, `--json` y `--help`.

### Dashboard

`pnpm dev` levanta `@victoria/web`. El motor corre en un Web Worker y la UI permite elegir país, avanzar el reloj semanal, consultar KPIs con desglose causal, gestionar presupuesto/decisiones discretas, recursos, Congreso de reformas, Gabinete, comercio, eventos y *Buzón*, *Journal*/seguridad, y guardar/cargar partidas en IndexedDB (`v0.4.0`, con migración desde `v0.2.0`/`v0.3.0`). Para añadir un país jugable basta con un JSON en [`packages/data/countries/`](packages/data/countries/) y registrarlo en [`packages/data/src/index.ts`](packages/data/src/index.ts), sin tocar React ni el motor.

## Hoja de ruta

1. **Cimientos y datos** (completada): modelo económico, esquemas y perfiles 2022.
2. **Motor headless para un país** (completada): tick semanal, sistemas económicos y CLI.
3. **Mundo interconectado e IA** (completada): comercio bilateral, mercados globales, eventos e IA económica.
4. **Dashboard MVP v0.1** (completada): selección de país, KPIs, causalidad, gráficas y persistencia.
5. **Jugabilidad semanal y onboarding v0.2.x** (completada): crisis, *Journal*, *Buzón*, tutorial, persistencia escalable.
6. **Profundidad socioeconómica y política v0.3** (completada): 8 recursos, Congreso de reformas, Gabinete IA v1, calibración a 480 semanas.
7. **NeoWorld Capa 1 — Core Graybox** (completada, pendiente Playtest Gate): Escenario Año 2000, horizonte 2000–2200, regiones/ciudades, megaproyectos, controles discretos, reformas macro, política v2, gabinete v2 y calibración de 20/200 años.
8. **Capa 2+** (no iniciada, bloqueada por Playtest Gate): profundización de gameplay, I+D/defensa y expansión.

## Documentos de referencia

- [Calibración NeoWorld Capa 1 y Protocolo de Playtest](docs/calibracion_neoworld_capa1.md)
- [Seguimiento del progreso](docs/progress.md)
- Guías de diseño del plan activo (no versionadas): `docs/plans/neoworld_gdd.md`, `docs/plans/diseno_capa_1_neoworld.md`, `docs/plans/plan_de_ejecucion_capa_1.md`.
- Calibraciones históricas del prototipo 2022 (rama `main`): `docs/calibracion_fase1.md`, `docs/calibracion_fase2.md`, `docs/calibracion_fase3_5.md`, `docs/calibracion_fase4.md`.
