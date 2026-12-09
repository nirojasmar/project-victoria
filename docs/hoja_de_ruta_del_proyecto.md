# Hoja de Ruta del Proyecto (Roadmap — v0.1 a v1.0)

Esta hoja de ruta organiza la evolución de *Project Victoria* en fases incrementales. Las **Fases 0 a 3.5** están completadas; la **Fase 3.6 (v0.2.2)** cierra las correcciones y mejoras del playtest de v0.2 antes de abordar los sistemas profundos de las Fases 4 a 6.

---

## Fases Completadas (v0.1 – v0.2)

* **Fase 0 — Cimientos, Diseño Matemático y Datos:** Completada. Monorepo `pnpm`, fórmulas base y 13 perfiles JSON (12 países jugables + `RDM`) con línea base 2021/2022.
* **Fase 1 — Motor *Headless* (1 País):** Completada. Simulación pura, determinista y trazable (`TrackedMetric`) + CLI de consola.
* **Fase 2 — Mundo Interconectado e IA Básica:** Completada. Matriz comercial bilateral $13 \times 13$ conservativa ($\sum X_i = \sum M_i$), mercados globales endógenos, eventos 2022 y IA económica por reglas.
* **Fase 3 — Dashboard Jugable (MVP v0.1):** Completada. Aplicación web (`apps/web`) con React, Vite, Web Worker, Zustand, ECharts, TanStack Table, `<CausalTooltip>` y guardado/carga determinista.
* **Fase 3.5 — Ritmo Semanal, Crisis, *Journal* y *Buzón* (v0.2):** Completada. Migración a 48 ticks/año, opciones de dificultad, Índice de Seguridad, modificadores estructurales, *Journal*, eventos dinámicos, *Buzón* estilo *Football Manager*, `<NumericSlider>` y Glosario.

---

## Fase 3.6: Pulido, Persistencia Escalable, Balance y Onboarding (v0.2.2)

**Objetivo:** Resolver los bloqueadores y fricciones detectados en el playtest de la v0.2 antes de escalar el motor en la Fase 4.

* **Persistencia Escalable (IndexedDB + Compactación):** Reemplazar `localStorage` por `SaveStorageAdapter` asíncrono sobre `IndexedDB` (separando metadatos de payloads), recortar `causalLog` persistido al país jugador, deduplicar/cuantizar `history` y habilitar borrado de slots (preparado para `FileSystemSaveAdapter` en escritorio).
* **Crisis Visibles y Derrota Efectiva:** Conectar `events_2022_2026.json` en la sesión web, añadir banner fijo de crisis con cuenta regresiva hacia destitución/default y recalibrar los umbrales de crisis social y de deuda.
* **Balance de Seguridad y Dificultad:** Sustituir el tope duro de gasto en `security.ts` por rendimientos decrecientes suaves, calibrar el objetivo de pacificación en Colombia y aplicar los modificadores de dificultad de forma perceptible sobre el país del jugador.
* **Previsión de Políticas en Vivo (*What-If*):** Función pura `previewPolicyImpact()` en `@victoria/engine` y tarjeta de previsión en `EconomyTab`, `BudgetTab` y `TradeAndWorldTab` mostrando el efecto estimado antes de confirmar cambios.
* **Cadenas de Eventos Ramificadas:** Soporte *data-driven* (`nextEventId`, `chainDelayWeeks`, `setsFlags`, `onJournalCompleted`, `onTechUnlocked`) con cadenas narrativas de 2–3 pasos que culminan en buffs o debuffs.
* **Onboarding Contextual y Modo Tutorial:** *Spotlight* superpuesto la primera vez que el jugador entra a cada pestaña + **Partida Tutorial** guiada de ~16 semanas para aprender a resolver inflación, déficit, desempleo y seguridad.

**Entregable:** **v0.2.2 Estable y Pulida**, lista para sesiones largas de playtest sin errores de cuota ni fricción de entrada.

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
  * Red tecnológica civil y militar (propulsión, materiales, sensores, IA, energía, ciberseguridad) conectada a cadenas de eventos (`onTechUnlocked`).
  * **Diseñador Modular (estilo *Stellaris*):** Creación de plantillas de blindados, drones, aeronaves y buques acopladas a los recursos avanzados (armas, electrónica, maquinaria) y a la capacidad industrial del país.
  * Logística militar y resolución estratégica de conflictos con impacto fiscal real.

**Entregable:** **v0.5** con geopolítica completa (confianza, alianzas, ONU) y diseñador modular de defensa.

---

## Fase 6: Mapa Interactivo, Arte Definitivo y Expansión Global (v1.0)

**Objetivo:** Elevar la presentación visual, escalar el mundo y abrir el juego a la comunidad.

* **Mapa Geopolítico Interactivo:** Mapa 2D/globo (MapLibre GL / D3-geo) con capas de PIB per cápita, rutas comerciales, seguridad, alianzas y zonas de conflicto.
* **Iconografía Definitiva:** Reemplazo de emojis *proof of concept* por set de iconos SVG personalizados y pulido visual completo.
* **Empaquetado de Escritorio y Expansión:** Adaptador `FileSystemSaveAdapter` para Tauri/Electron, incorporación de nuevos países jugables (recortando su peso de `RDM`) y documentación oficial para *modding*.

**Entregable:** **Lanzamiento v1.0** de *Project Victoria*.