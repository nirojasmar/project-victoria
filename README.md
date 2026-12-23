# Project Victoria

Project Victoria es un simulador macroeconómico y de gestión estatal. La idea central es poner al jugador al mando de un país real y hacer que sus decisiones —sobre impuestos, gasto, infraestructura y política monetaria— produzcan consecuencias económicas y sociales comprensibles a lo largo del tiempo.

El proyecto prioriza una simulación coherente y explicable antes que los gráficos: gobernar debe implicar decisiones con costos, demoras y efectos en cadena, no solo aumentar indicadores.

## Objetivo del MVP

Crear una partida jugable de **enero de 2022 a diciembre de 2032**, con **480 turnos semanales** (48 por año). El jugador podrá dirigir cualquiera de los 12 países iniciales y observar la evolución de su economía, sus finanzas públicas y su situación social.

El MVP se concentra en:

- Producción y crecimiento en agricultura, petróleo y minería, industria, servicios y tecnología.
- Inflación, empleo, informalidad, tasas de interés y tipo de cambio simplificado.
- Impuestos, presupuesto, deuda soberana y riesgo país.
- Infraestructura de energía, transporte y telecomunicaciones como capacidad productiva y posibles cuellos de botella.
- Inversión pública y privada, comercio bilateral básico y aprobación ciudadana.
- Seguridad interna, crisis, modificadores estructurales y objetivos de *Journal*.
- Eventos interactivos con decisiones y un *Buzón* que explica sus *trade-offs*.
- Indicadores con explicaciones de sus principales causas, para que los cambios no sean una “caja negra”.

La investigación y el gasto de defensa estarán representados de forma simplificada en el MVP. La investigación, los mercados detallados y los conflictos quedan para fases posteriores.

## Escenario inicial

El escenario comienza en 2022 e incluye 12 países jugables:

**Argentina, Brasil, China, Colombia, Alemania, España, Reino Unido, Japón, México, Rusia, Arabia Saudí y Estados Unidos.**

También incluye **Resto del Mundo (RdM)**, una entidad abstracta no jugable que representa la actividad económica del resto del planeta y ayuda a cerrar los flujos comerciales. Los perfiles iniciales están en [`packages/data/countries/`](packages/data/countries/).

## Enfoque técnico

- **Monorepo con pnpm workspaces**, separado en aplicaciones y paquetes.
- **Motor headless en TypeScript**, desacoplado de la interfaz y diseñado para poder simular partidas desde la consola.
- **Datos de países en JSON**, para que las características nacionales no dependan de reglas específicas codificadas en el motor.
- **Mundo interconectado**: los 12 países jugables y RdM comparten mercados globales de demanda, petróleo y tasa libre de riesgo, comercio bilateral conservativo, eventos históricos de 2022 y una IA económica por reglas para los países no controlados por el jugador.
- **Funciones puras, estado inmutable y aleatoriedad con semilla**, para que las simulaciones sean reproducibles y comprobables.
- **Validación con Zod y pruebas con Vitest**, incluyendo invariantes y escenarios de estrés.
- **Interfaz web tipo dashboard** con React y Vite, que consume el motor desde un Web Worker: la UI no contiene fórmulas económicas, solo presenta estado y explicaciones.

El estado de cada mes y su historial se mantendrán separados. El motor también deberá registrar los factores que contribuyen a cambios importantes, de modo que la interfaz pueda explicar sus resultados.

## Plan de desarrollo

La hoja de ruta avanza por entregas incrementales:

1. **Cimientos y datos** (completada): definir el modelo económico, el esquema de países y los perfiles iniciales de 2022.
2. **Motor headless para un país** (completada): tick mensual, sistemas económicos y fiscales, y un ejecutor de consola para partidas de diez años.
3. **Mundo interconectado e IA básica** (completada): comercio entre los países y RdM, mercados globales, choques y eventos, y decisiones de los países controlados por la computadora.
4. **Dashboard jugable — MVP v0.1** (completada): selección de país, indicadores, controles de gestión, explicaciones causales, gráficas e historial.
5. **Jugabilidad semanal, persistencia y onboarding — v0.2.2** (completada), en cuatro olas: (1) persistencia IndexedDB `v0.3.0` y eventos históricos 2022–2026 con crisis y derrota; (2) rebalanceo de seguridad, dificultad diferenciada y previsión *What-If*; (3) cadenas de eventos ramificadas con *Buzón*; (4) *Spotlight* por pestaña y *Partida Tutorial* de cinco misiones.
6. **Profundidad socioeconómica y política — v0.3 (completada):** en seis olas (0-5): 8 recursos con control indirecto (precios, capacidad, subsidios, aranceles y comercio), Congreso de reformas macro (6 categorías de leyes) y ciclos electorales, Gabinete de 5 ministros IA delegables, guardado `v0.4.0` con migración desde `v0.2.0`/`v0.3.0` y calibración global a 480 semanas; ver [Calibración de Fase 4](docs/calibracion_fase4.md).
7. **Investigación y defensa:** desarrollo tecnológico, industria de defensa y diseño modular de equipamiento.
8. **Expansión y pulido — v1.0:** más países, mapa interactivo y soporte para modificaciones.

### Fase 1: motor headless (completada)

La Fase 1 se ejecutó en cinco olas:

1. **Contratos y cimientos:** utilidades matemáticas, métricas trazables, validación de los 13 perfiles, estado inicial y generador aleatorio determinista.
2. **Economía real:** políticas, demografía, infraestructura, clima de inversión, producción sectorial y mercado laboral.
3. **Comercio y estabilidad:** comercio exterior simplificado, tipo de cambio, inflación, finanzas públicas, deuda y política interna.
4. **Simulación y consola:** orquestador mensual `step()`, historial, ejecución de múltiples turnos y exportación CSV/JSON.
5. **Verificación y calibración:** pruebas de invariantes y estrés para los 12 países, pruebas causales y ajuste de parámetros.

**La Fase 1 no equivalía al MVP jugable.** Su entregable era el motor de consola para un país; el MVP se completa con el dashboard.

### Fase 2: mundo interconectado e IA (completada)

La Fase 2 se ejecutó en seis olas:

0. **Deuda técnica de Fase 1:** clima de inversión unificado de cinco pilares, estabilidad social reequilibrada, modelo fiscal basado en datos (`otherRevenuePctGdp`, `isReserveCurrency`), ancla cambiaria por PPA y cuenta de capital.
1. **Contratos mundiales:** `WorldState` con las 13 entidades, matrices de comercio bilateral, inicialización del mundo e historial global columnar.
2. **Mercados y comercio:** mercados globales endógenos (tasa libre de riesgo, demanda, petróleo) y comercio bilateral conservativo con aranceles y competitividad.
3. **Eventos y azar:** estocasticidad determinista por RNG y catálogo de ocho eventos históricos de 2022 (`packages/data/events_2022.json`).
4. **IA económica v1:** regla de Taylor, consolidación fiscal, estímulo, aranceles e inversión en infraestructura para los países no jugados.
5. **Orquestación:** `stepWorld`, `runWorldSimulation`, modo `--world` del CLI, invariantes de conservación, contagio mundial y calibración global.

### Fase 4: profundidad socioeconómica y política (completada)

La Fase 4 (v0.3) se desarrolló en seis olas (0-5):

0. **Ola 0 — Contratos, datos y persistencia:** esquemas Zod de recursos, reformas/Congreso y gabinete; catálogos *data-driven* (`resources.json`, `reforms.json`, `ministers_pool.json`), extensión de los 13 perfiles de país y migrador de guardado `0.3.0 → 0.4.0` (con compatibilidad `0.2.0`).
1. **Ola 1 — Recursos indirectos y comercio por bien:** 8 recursos (`food`, `energy`, `minerals`, `materials`, `machinery`, `pharma`, `electronics`, `armaments`) con capacidad, producción, cuellos de botella de insumos, comercio bilateral conservativo, precios globales en `[40, 250]` y cierre del canal aranceles → PIB.
2. **Ola 2 — Congreso, reformas y elecciones:** 6 categorías de leyes macro (18 reformas), flujo bicameral o por facciones (`Estudio → Debate → Cámara Baja → Cámara Alta`), concesiones, sobornos con riesgo de escándalo y ciclos electorales.
3. **Ola 3 — Gabinete IA y orquestación:** 5 ministerios (`finance`, `central_bank`, `industry_trade`, `infra_social`, `security_defense`) con mandatos, competencia, integridad, delegación, memorandos al *Buzón* e integración en `stepWorld` y el Web Worker. La previsión *What-If* (`previewPolicyImpact`) evalúa las políticas en borrador, incluidas `resourcePolicies`, y no ejecuta decisiones futuras de ministros IA delegados.
4. **Ola 4 — Interfaz web v0.3:** pestañas de Recursos, Congreso y Gabinete integradas en el dashboard, con badges de delegación y *Spotlight* contextual.
5. **Ola 5 — Invariantes, calibración y cierre:** invariantes a 480 semanas, flujo E2E en web con recarga determinista `v0.4.0` y calibración global documentada en [Calibración de Fase 4](docs/calibracion_fase4.md).

## Estado actual

Están completadas las Fases 1, 2, 3, 3.5, 3.6 y 4 (v0.3), por lo que la versión actual disponible es **v0.3**. El mundo de 13 entidades (12 países + RdM) mantiene 8 recursos con control indirecto (precios, capacidad, subsidios, aranceles y comercio), un Congreso de reformas macro con elecciones y un Gabinete de 5 ministros IA delegables; el CLI exporta tablas/CSV/JSON y el dashboard incluye los paneles de recursos, Congreso y gabinete.

Los 13 perfiles se validan con Zod y la cobertura es de **1024 pruebas** (680 del motor, 27 del CLI y 317 de la web). Incluye invariantes mundiales a 480 ticks, conservación del comercio, contagio, eventos históricos 2022–2026, calibración semanal, simulación de 120 meses desde la UI y verificación del flujo completo de juego, incluidas las cadenas de eventos y la persistencia en IndexedDB.

Las dependencias están al día (Vitest 5.1.2 y Zod 4.6.7), con las alertas de seguridad resueltas.

### Cómo ejecutarlo

```bash
pnpm install
pnpm typecheck
pnpm test

# Dashboard jugable en http://localhost:5173
pnpm dev

# Build de producción del dashboard
pnpm --filter @victoria/web build

# Simulación de un país durante 10 años (480 semanas, 2022-2032)
pnpm sim -- --country COL --weeks 480

# Simulación mundial (13 entidades, IA para el resto)
pnpm sim -- --world --weeks 480
pnpm sim -- --world --mode historical_2022 --player COL
pnpm sim -- --world --player COL --weeks 480 --difficulty hard --seed 42

# Exportaciones
pnpm sim -- --country ARG --csv argentina.csv
pnpm sim -- --country USA --json usa.json
pnpm sim -- --world --json world.json
```

Países disponibles: ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RUS, SAU y USA. Flags: `--country`, `--world`, `--mode` (`sandbox` o `historical_2022`), `--player`, `--weeks` (por defecto 480), `--difficulty` (`easy`, `standard` o `hard`), `--months` (alias retrocompatible), `--seed` (por defecto 42), `--csv`, `--json` y `--help`.

### Dashboard

`pnpm dev` levanta la aplicación web. Al abrirla se elige uno de los 12 países jugables, la dificultad y la semilla, o se inicia directamente la *Partida Tutorial* (Colombia, dificultad fácil, semilla fija) con cinco misiones guiadas. Desde el dashboard se puede:

- Avanzar semana a semana (o un mes), pausar y cambiar la velocidad.
- Consultar los KPIs principales; el desglose causal de PIB, inflación y aprobación explica qué factores empujaron el cambio del último tick.
- Revisar avisos del país (inflación, deuda, infraestructura, aprobación, seguridad), el banner de crisis con cuenta regresiva, gráficas e historial.
- Ajustar impuestos, gasto, infraestructura y política monetaria con sliders e input numérico exacto, viendo la previsión *What-If* antes de aplicar los cambios.
- Resolver eventos interactivos y seguir cadenas ramificadas en el *Buzón*, y consultar objetivos, modificadores y seguridad en el *Journal*.
- Seguir el *Spotlight* contextual de cada pestaña y las misiones del tutorial sin bloquear la partida.
- Guardar, sobrescribir, cargar o eliminar partidas `v0.4.0` en IndexedDB (con migración automática desde `v0.2.0`/`v0.3.0`), además de exportar e importar `.json` y usar el autoguardado.

El motor corre en un Web Worker; la interfaz solo lee estado y resultados. Para añadir un país jugable basta con un JSON en [`packages/data/countries/`](packages/data/countries/) y registrarlo en el manifiesto [`packages/data/src/index.ts`](packages/data/src/index.ts), sin tocar React ni el motor.

Los documentos de referencia son:

- [Objetivo y alcance del MVP](docs/objetivo_del_mvp.md)
- [Hoja de ruta del proyecto](docs/hoja_de_ruta_del_proyecto.md)
- [Outline técnico y esquema de datos](docs/outline_tecnico_y_esquema_de_datos.md)
- [Seguimiento del progreso](docs/progress.md)
- [Calibración de Fase 1](docs/calibracion_fase1.md)
- [Calibración de Fase 2](docs/calibracion_fase2.md)
- [Calibración de Fase 3.5](docs/calibracion_fase3_5.md)
- [Calibración de Fase 4](docs/calibracion_fase4.md)
