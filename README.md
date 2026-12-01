# Project Victoria

Project Victoria es un simulador macroeconómico y de gestión estatal. La idea central es poner al jugador al mando de un país real y hacer que sus decisiones —sobre impuestos, gasto, infraestructura y política monetaria— produzcan consecuencias económicas y sociales comprensibles a lo largo del tiempo.

El proyecto prioriza una simulación coherente y explicable antes que los gráficos: gobernar debe implicar decisiones con costos, demoras y efectos en cadena, no solo aumentar indicadores.

## Objetivo del MVP

Crear una partida jugable de **enero de 2022 a diciembre de 2032**, con 120 turnos mensuales. El jugador podrá dirigir cualquiera de los 12 países iniciales y observar la evolución de su economía, sus finanzas públicas y su situación social.

El MVP se concentra en:

- Producción y crecimiento en agricultura, petróleo y minería, industria, servicios y tecnología.
- Inflación, empleo, informalidad, tasas de interés y tipo de cambio simplificado.
- Impuestos, presupuesto, deuda soberana y riesgo país.
- Infraestructura de energía, transporte y telecomunicaciones como capacidad productiva y posibles cuellos de botella.
- Inversión pública y privada, comercio bilateral básico y aprobación ciudadana.
- Indicadores con explicaciones de sus principales causas, para que los cambios no sean una “caja negra”.

La investigación y el gasto de defensa estarán representados de forma simplificada en el MVP. La investigación, la política avanzada, los mercados detallados y los conflictos quedan para fases posteriores.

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
- **Interfaz web tipo dashboard** prevista para una fase posterior del MVP; la arquitectura planteada usa React y Vite.

El estado de cada mes y su historial se mantendrán separados. El motor también deberá registrar los factores que contribuyen a cambios importantes, de modo que la interfaz pueda explicar sus resultados.

## Plan de desarrollo

La hoja de ruta avanza por entregas incrementales:

1. **Cimientos y datos** (completada): definir el modelo económico, el esquema de países y los perfiles iniciales de 2022.
2. **Motor headless para un país** (completada): tick mensual, sistemas económicos y fiscales, y un ejecutor de consola para partidas de diez años.
3. **Mundo interconectado e IA básica** (completada): comercio entre los países y RdM, mercados globales, choques y eventos, y decisiones de los países controlados por la computadora.
4. **Dashboard jugable — MVP v0.1** (siguiente): selección de país, indicadores, controles de gestión, explicaciones causales, gráficas e historial.
5. **Profundidad socioeconómica y política:** bienes estratégicos, reformas, proyectos de infraestructura concretos y diplomacia económica.
6. **Investigación y defensa:** desarrollo tecnológico, industria de defensa y diseño modular de equipamiento.
7. **Expansión y pulido — v1.0:** más países, mapa interactivo y soporte para modificaciones.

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

## Estado actual

Las Fases 1 y 2 están completadas. El motor simula un país o el mundo completo (12 países jugables más RdM) durante 120 meses, con resultados reproducibles por semilla, y el CLI exporta tabla, CSV y JSON. Los 13 perfiles se validan con Zod y la cobertura es de 405 pruebas (382 del motor y 23 del CLI), más un `it.fails` documentado, incluyendo invariantes mundiales, conservación del comercio, contagio, eventos y calibración a 120 y 240 meses.

Las dependencias están al día (Vitest 5.1.2 y Zod 4.6.7), con las alertas de seguridad resueltas.

La aplicación web todavía no existe: `apps/web` está vacío y el script `pnpm dev` apuntará a ese workspace en una fase posterior. El siguiente hito es la Fase 3 (dashboard jugable, MVP v0.1).

### Cómo ejecutarlo

```bash
pnpm install
pnpm typecheck
pnpm test

# Simulación de un país durante 10 años (2022-2032)
pnpm sim -- --country COL --months 120

# Simulación mundial (13 entidades, IA para el resto)
pnpm sim -- --world --months 120
pnpm sim -- --world --mode historical_2022 --player COL

# Exportaciones
pnpm sim -- --country ARG --csv argentina.csv
pnpm sim -- --country USA --json usa.json
pnpm sim -- --world --json world.json
```

Países disponibles: ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RUS, SAU y USA. Flags: `--country`, `--world`, `--mode` (`sandbox` o `historical_2022`), `--player`, `--months` (por defecto 120), `--seed` (por defecto 42), `--csv`, `--json` y `--help`.

Los documentos de referencia son:

- [Objetivo y alcance del MVP](docs/objetivo_del_mvp.md)
- [Hoja de ruta del proyecto](docs/hoja_de_ruta_del_proyecto.md)
- [Outline técnico y esquema de datos](docs/outline_tecnico_y_esquema_de_datos.md)
- [Seguimiento del progreso](docs/progress.md)
- [Calibración de Fase 1](docs/calibracion_fase1.md)
- [Calibración de Fase 2](docs/calibracion_fase2.md)
