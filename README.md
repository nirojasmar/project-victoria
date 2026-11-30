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
- Inversión pública y privada, comercio exterior básico y aprobación ciudadana.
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
- **Funciones puras, estado inmutable y aleatoriedad con semilla**, para que las simulaciones sean reproducibles y comprobables.
- **Validación con Zod y pruebas con Vitest**, incluyendo invariantes y escenarios de estrés.
- **Interfaz web tipo dashboard** prevista para una fase posterior del MVP; la arquitectura planteada usa React y Vite.

El estado de cada mes y su historial se mantendrán separados. El motor también deberá registrar los factores que contribuyen a cambios importantes, de modo que la interfaz pueda explicar sus resultados.

## Plan de desarrollo

La hoja de ruta avanza por entregas incrementales:

1. **Cimientos y datos:** definir el modelo económico, el esquema de países y los perfiles iniciales de 2022.
2. **Motor headless para un país:** completar el tick mensual, los sistemas económicos y fiscales, y un ejecutor de consola para partidas de diez años.
3. **Mundo interconectado e IA básica:** simular comercio entre los países y RdM, choques globales y decisiones de los países controlados por la computadora.
4. **Dashboard jugable — MVP v0.1:** selección de país, indicadores, controles de gestión, explicaciones causales, gráficas e historial.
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

**La Fase 1 no equivale todavía al MVP jugable.** Su entregable es el motor de consola para un país; el MVP se completa con el mundo interconectado y el dashboard.

## Estado actual

La Fase 1 está completada: el motor headless y el corredor de consola simulan un país durante 120 meses y exportan tabla anual, CSV y JSON. El motor es TypeScript puro, determinista con semilla, valida los 13 perfiles con Zod y está cubierto por 204 pruebas (196 del motor y 8 del CLI), incluidas invariantes sobre los 12 países jugables, escenarios de estrés y calibración.

La aplicación web todavía no existe: `apps/web` está vacío y el script `pnpm dev` apuntará a ese workspace en una fase posterior. El siguiente hito es la Fase 2 (mundo interconectado e IA básica).

### Cómo ejecutarlo

```bash
pnpm install
pnpm typecheck
pnpm test

# Simulación de 10 años (2022-2032)
pnpm sim -- --country COL --months 120

# Exportaciones
pnpm sim -- --country ARG --csv > argentina.csv
pnpm sim -- --country USA --json > usa.json
```

Países disponibles: ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RUS, SAU y USA. Flags: `--country`, `--months` (por defecto 120), `--seed` (por defecto 42), `--csv`, `--json` y `--help`.

Los documentos de referencia son:

- [Objetivo y alcance del MVP](docs/objetivo_del_mvp.md)
- [Hoja de ruta del proyecto](docs/hoja_de_ruta_del_proyecto.md)
- [Outline técnico y esquema de datos](docs/outline_tecnico_y_esquema_de_datos.md)
- [Seguimiento del progreso](docs/progress.md)
