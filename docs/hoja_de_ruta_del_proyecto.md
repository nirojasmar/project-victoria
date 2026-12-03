# Hoja de Ruta del Proyecto (Roadmap — v0.1 a v1.0)

Esta hoja de ruta organiza la evolución de *Project Victoria* en fases incrementales. Las **Fases 0 a 3** (cierre técnico del MVP v0.1) están completadas; a partir de la **Fase 3.5** se integran las lecciones del primer playtest (diciembre 2026) y los sistemas avanzados hacia la **v1.0**.

---

## Fases Completadas (MVP v0.1)

* **Fase 0 — Cimientos, Diseño Matemático y Datos:** Completada. Monorepo `pnpm`, fórmulas base y 13 perfiles JSON (12 países jugables + `RDM`) con línea base 2021/2022.
* **Fase 1 — Motor *Headless* (1 País):** Completada. Simulación pura, determinista y trazable (`TrackedMetric`) + CLI de consola.
* **Fase 2 — Mundo Interconectado e IA Básica:** Completada. Matriz comercial bilateral $13 \times 13$ conservativa ($\sum X_i = \sum M_i$), mercados globales endógenos, eventos 2022 y IA económica por reglas.
* **Fase 3 — Dashboard Jugable (MVP v0.1):** Completada. Aplicación web (`apps/web`) con React, Vite, Web Worker, Zustand, ECharts, TanStack Table, `<CausalTooltip>` y guardado/carga determinista.

---

## Fase 3.5: Jugabilidad, Ritmo Semanal, Crisis y *Buzón* (v0.2)

**Objetivo:** Transformar el simulador funcional en un **juego tenso, comprensible y entretenido**, donde las decisiones tengan consecuencias visibles a corto y mediano plazo, existan objetivos claros y condiciones reales de derrota.

### 1. Escala Temporal y Ritmo
* **Migración a Ticks Semanales (4 semanas/mes = 48 ticks/año):** Adaptar el motor y las constantes de `ENGINE_CONFIG` a resolución semanal para que los 10 años tengan ritmo de juego real (estilo *Victoria 3*), permitiendo eventos, crisis y reacciones frecuentes sin esperar décadas para ver efectos.
* **Opciones de Dificultad:** Presets configurables al iniciar partida (*Fácil*, *Estándar*, *Realista/Difícil*) que ajustan tolerancia fiscal, severidad de shocks, agresividad de la IA y umbrales de crisis.

### 2. Onboarding, Precisión y UX del Dashboard
* **Tutorial / Onboarding y Glosario:** Guía inicial interactiva del tablero, *tooltips* explicativos en **cada slider** (qué hace y qué índices afecta) y un **Glosario** accesible desde el menú.
* **Input Numérico Exacto en Sliders:** Cada slider incluye un campo de texto/número sincronizado para fijar tasas precisas (ej. arancel del `3.5%`).
* **Presupuesto Nacional Fijo en `KpiStrip`:** Mostrar el saldo fiscal / estado presupuestario siempre visible en la barra superior sin importar la pestaña activa.
* **Identidad Visual Inicial (Iconos):** Iconos/banderas (emojis como *proof of concept*, preparados para migrarse a SVG personalizados) para países, pestañas e índices.

### 3. Objetivos, Crisis, Derrota y Retos Estructurales
* **Condiciones de Derrota y Umbrales de Crisis:** Rupturas de régimen reales cuando el país cruza líneas rojas (default soberano / cierre de crédito por deuda explosiva, hiperinflación descontrolada, colapso de reservas o estallido social que deriva en destitución).
* ***Journal* de Objetivos:** Diario nacional con metas a corto, mediano y largo plazo adaptadas al arquetipo del país para guiar al jugador a sacar adelante su nación.
* **Índice de Seguridad y Modificadores Estructurales (*Crippling Debuffs*):** Sistema 100% *data-driven* de lastres estructurales ligados al *Journal*. Incluye el **Índice de Seguridad** (`0–100`) y, como primer caso insignia, el conflicto armado interno / guerrillas en Colombia: un lastre severo que, al resolverse mediante inversión y estrategia, libera un impulso estructural hacia potencia regional.

### 4. Narrativa Viva, Eventos Dinámicos y Contagio Visible
* **Tab de *Buzón* (estilo *Football Manager*):** Bandeja central de noticias, alertas de ministros (plantillas extensas de texto reactivo), avisos de impacto de otros países sobre el tuyo y decisiones pendientes.
* **Eventos Dinámicos con Decisiones:** Eventos emergentes (escándalos de corrupción, protestas, ferias mundiales, crisis sectoriales, descubrimientos) donde el jugador elige entre opciones con *trade-offs* reales.
* **Cobertura Histórica 2022–2026:** Ampliar el catálogo de eventos mundiales y regionales desde 2022 hasta la actualidad (activable en modo histórico).

**Entregable:** **v0.2 Jugable** en escala semanal, con *Buzón*, *Journal*, crisis/derrota, dificultad, Índice de Seguridad y UX pulida.

---

## Fase 4: Economía de Recursos (Control Indirecto), Congreso y Ministros IA (v0.3)

**Objetivo:** Profundizar la gestión interna con cadenas productivas reales sin microgestión de edificios, fricción política legislativa y delegación administrativa.

* **Economía de Recursos con Control Indirecto:**
  * Desglosar los 5 sectores en cadenas de **recursos primarios** (alimentos, textiles, madera, hidrocarburos, minerales) y **recursos avanzados** (medicamentos, maquinaria, electrónica, armas).
  * **Sin microgestión de edificios:** El jugador no construye ni opera fábricas privadas directamente; gobierna la oferta mediante **estímulos fiscales, regulatorios, crédito e infraestructura** (dejando abierta la propiedad estatal directa solo si se introducen regímenes económicos distintos en el futuro).
  * Los recursos se consumen internamente, alimentan industrias avanzadas y se exportan/importan en la matriz bilateral.
* **Sistema Político y Congreso:**
  * Partidos políticos con ideologías y escaños en el Congreso/Parlamento.
  * Ciertas reformas (impuestos mayores, presupuesto estructural, leyes clave) requieren **aprobación legislativa**, con mecánicas de negociación, concesiones y sobornos/lobby (con riesgo de escándalo de corrupción en el *Buzón*).
* **Ministros IA (Delegación):**
  * Gabinete de ministros (Hacienda, Economía, Infraestructura, Seguridad/Interior, Comercio) a los que el jugador puede delegar responsabilidades automáticas según una directiva (*Conservador*, *Desarrollista*, *Austeridad*) para aligerar la carga operativa.

**Entregable:** **v0.3** con cadenas de recursos indirectas, Congreso interactivo y delegación ministerial.

---

## Fase 5: Diplomacia Activa, Naciones Unidas e Industria de Defensa Modular (v0.4 – v0.5)

**Objetivo:** Dar vida plena a la geopolítica multilateral y materializar la visión de diseño modular militar inspirada en *Stellaris*.

* **Diplomacia Económica y Militar:**
  * **Sistema de Confianza Bilateral:** La IA de cada país evalúa y ajusta su postura según la percepción de las acciones del jugador (aranceles, cumplimiento de acuerdos, estabilidad, seguridad).
  * Tratados comerciales bilaterales/regionales, sanciones dirigidas, acuerdos de defensa y **alianzas militares**.
* **Naciones Unidas (ONU):**
  * Foro multilateral donde los países proponen **resoluciones** (sanciones, ayuda humanitaria, estándares climáticos/comerciales, misiones de paz) que otorgan ventajas o desventajas concretas, incluyendo **poder de veto** para los miembros permanentes.
* **I+D Aplicada y Diseñador Modular de Armamento:**
  * Red tecnológica civil y militar (propulsión, materiales, sensores, IA, energía, ciberseguridad).
  * **Diseñador Modular (estilo *Stellaris*):** Creación de plantillas de blindados, drones, aeronaves y buques acopladas a los recursos avanzados (armas, electrónica, maquinaria) y a la capacidad industrial del país.
  * Logística militar y resolución estratégica de conflictos con impacto fiscal real.

**Entregable:** **v0.5** con geopolítica completa (confianza, alianzas, ONU) y diseñador modular de defensa.

---

## Fase 6: Mapa Interactivo, Arte Definitivo y Expansión Global (v1.0)

**Objetivo:** Elevar la presentación visual, escalar el mundo y abrir el juego a la comunidad.

* **Mapa Geopolítico Interactivo:** Mapa 2D/globo (MapLibre GL / D3-geo) con capas de PIB per cápita, rutas comerciales, seguridad, alianzas y zonas de conflicto.
* **Iconografía Definitiva:** Reemplazo de emojis *proof of concept* por set de iconos SVG personalizados y pulido visual completo.
* **Expansión de Países y *Modding*:** Incorporación de nuevos países jugables (recortando su peso de `RDM`) y documentación oficial para crear escenarios, eventos, recursos y países personalizados.

**Entregable:** **Lanzamiento v1.0** de *Project Victoria*.