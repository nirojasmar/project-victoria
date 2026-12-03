# Documento de Visión y Alcance: Project Victoria v1.0

## 1. Propósito y Fantasía Central

*Project Victoria* responde a una fantasía concreta de gran estrategia moderna: **"¿Qué pasaría si hoy asumiera la presidencia de un país real y tuviera que levantarlo enfrentando su economía, su política, sus crisis internas y la presión del mundo?"**

Tras validar la arquitectura base en el **MVP v0.1** (simulador macroeconómico acoplado de 13 entidades con dashboard web), el objetivo hacia la **v1.0** es transformar ese motor en un **juego de estrategia sandbox profundo, tenso y rejugable** que combine lo mejor de tres referentes sin copiar sus debilidades:

1. **Profundidad socioeconómica de *Victoria* (sin microgestión de edificios):** El jugador no construye fábricas privadas una por una; gobierna una economía mixta moderna mediante **estímulos fiscales, legales, monetarios e infraestructura** que transforman cadenas reales de recursos.
2. **Narrativa reactiva y ritmo de *Football Manager*:** Un **Buzón** vivo con noticias, informes de ministros, alertas de contagio internacional y decisiones dinámicas que dan rostro humano y urgencia a los números semana a semana.
3. **Diseño modular de *Stellaris*:** Capacidad de investigar tecnología y diseñar equipamiento militar propio, directamente atado a la industria y recursos avanzados del país.

---

## 2. Pilares de Jugabilidad para la v1.0

### 2.1. Ritmo Semanal, Objetivos Claros y Riesgo Real
* **Escala semanal (48 ticks/año):** Permite sentir el peso de cada trimestre, reaccionar a crisis antes de que pasen 20 años y disfrutar decisiones frecuentes.
* ***Journal* de Objetivos y Modificadores Estructurales (*Crippling Debuffs*):** Cada país arranca con metas concretas y lastres históricos *data-driven* (por ejemplo, el **conflicto interno y el Índice de Seguridad en Colombia**, la inflación crónica en Argentina o la dependencia energética en Alemania). Superar esos lastres desbloquea un salto estructural real.
* **Condiciones de Derrota:** Gobernar tiene riesgo. Un default soberano incontrolable, un colapso de reservas o un estallido social prolongado pueden terminar en destitución o quiebra del Estado.
* **Niveles de Dificultad:** Opciones configurables para adaptar el reto desde partidas de exploración hasta escenarios de máxima exigencia.

### 2.2. Experiencia de Usuario Clara y Accesible
* **Onboarding y Transparencia Total:** Tutorial inicial, *tooltips* explicativos en cada slider, glosario integrado y trazabilidad causal (`TrackedMetric`) en todos los indicadores.
* **Control Preciso:** Sliders con entrada numérica directa, saldo presupuestario siempre visible en la cabecera e iconografía clara para países, pestañas e índices.
* **Delegación mediante Ministros IA:** Posibilidad de asignar áreas de gestión a ministros controlados por IA con lineamientos estratégicos para reducir la carga operativa cuando el jugador quiera enfocarse en otros frentes.

### 2.3. Economía de Recursos (Control Indirecto)
* Los 5 macrosectores se articulan en **recursos primarios** (alimentos, textiles, madera, energía, minerales) y **recursos avanzados** (medicamentos, maquinaria, electrónica, armamento).
* El sector privado responde a incentivos (impuestos sectoriales, crédito, infraestructura, seguridad, aranceles y leyes), permitiendo reindustrializar o diversificar un país sin microgestionar edificios individuales.

### 2.4. Política Interna, Eventos Dinámicos y *Buzón*
* **Congreso y Partidos:** Reformas de alto impacto requieren negociación parlamentaria con partidos de distintas ideologías, incluyendo concesiones políticas o sobornos/lobby con riesgo de escándalo.
* **Eventos Dinámicos e Históricos (2022–actualidad):** Desde escándalos de corrupción, protestas y ferias mundiales hasta shocks geopolíticos reales, todos canalizados por el **Buzón** con decisiones y consecuencias medibles.

### 2.5. Geopolítica Multilateral, ONU y Defensa Modular
* **Diplomacia con Confianza:** Las acciones del jugador modifican la percepción y confianza de los demás países, condicionando acuerdos comerciales, sanciones y **alianzas militares**.
* **Naciones Unidas:** Propuesta y votación de resoluciones internacionales con ventajas o penalizaciones reales, incluyendo **poder de veto**.
* **I+D y Diseñador Modular de Armamento:** Desarrollo tecnológico y diseño de unidades militares alimentado por la cadena productiva de recursos avanzados y el presupuesto de defensa.

### 2.6. Presentación Final y Expansión
* **Mapa Geopolítico Interactivo** con capas de datos, rutas comerciales y zonas de conflicto.
* **Iconos personalizados** y arquitectura abierta para añadir países y *mods* editando archivos de datos.

---

## 3. Criterios de Éxito de la v1.0 (Definition of Done)

La versión **v1.0** se considerará lista cuando se cumplan todas estas condiciones:

- [ ] **Onboarding y claridad:** Un jugador nuevo entiende qué hace cada control (slider/ley/estímulo) mediante *tooltips*, tutorial y glosario sin necesidad de leer documentación externa.
- [ ] **Tensión y rejugabilidad:** Existen condiciones claras de derrota y un *Journal* con retos estructurales diferenciados; levantar a Colombia (resolviendo su crisis de seguridad), estabilizar a Argentina o reindustrializar a Alemania ofrecen partidas radicalmente distintas.
- [ ] **Mundo vivo y reactivo:** Las decisiones de otros países, las resoluciones de la ONU, la confianza bilateral y los eventos dinámicos se sienten de forma tangible en el *Buzón* y en los indicadores del jugador.
- [ ] **Economía indirecta coherente:** Las cadenas de recursos primarios y avanzados se equilibran globalmente sin microgestión de edificios y responden de forma trazable a los estímulos del jugador.
- [ ] **Política y defensa integradas:** El Congreso genera fricción real al aprobar reformas, los Ministros IA asisten sin romper la economía y el diseñador modular militar se conecta directamente a la industria y las finanzas del país.
- [ ] **Estabilidad técnica:** Partidas de 10+ años en escala semanal (480+ ticks) corren de forma fluida en Web Worker, deterministas tras guardar/cargar, con mapa interactivo y 0 valores rotos (`NaN`/`Infinity`).