# Documento de Diseño: Objetivo y Alcance del MVP (v0.1)

## 1. Visión del Proyecto (El "Porqué")

Este proyecto nace de una fantasía concreta de gestión y estrategia: **"¿Qué pasaría si yo tomara las riendas de un país real hoy y aplicara mis propias reformas para sacarlo adelante?"**

A diferencia de otros juegos de gran estrategia donde el desarrollo nacional se siente plano o reducido a construir edificios en una lista, el núcleo de este simulador busca que **el esfuerzo de transformar un país sea tangible, difícil y profundamente gratificante**. Cada reforma fiscal, obra de infraestructura o decisión de inversión debe tener fricción real, tiempos de maduración y consecuencias en cadena.

### Visión a largo plazo
A medida que el proyecto madure, combinará:
* **Profundidad socioeconómica** inspirada en la serie *Victoria*, pero adaptada a los mecanismos reales del siglo XXI (bancos centrales, deuda soberana, cadenas de suministro, capital humano).
* **Diseño modular y técnico** inspirado en *Stellaris*, permitiendo diseñar equipamiento militar (drones, aeronaves, blindados, buques) y proyectos estratégicos directamente atados a la capacidad industrial y científica del país.

---

## 2. Objetivo Principal del MVP

Construir un **simulador macroeconómico y de gestión estatal jugable**, ambientado entre **enero de 2022 y diciembre de 2032** (120 turnos mensuales), donde el jugador pueda asumir el control de cualquiera de los 12 países iniciales y experimentar dilemas reales de gobierno con causas y efectos coherentes.

En esta primera versión, **los gráficos pasan a segundo plano**: el éxito se mide por la solidez matemática de la simulación, la claridad de la interfaz tipo tablero de control (*dashboard*) y la sensación de estar gobernando un país vivo.

---

## 3. Escenario Inicial (Mundo 2022)

El año 2022 ofrece un punto de partida rico en tensiones reales sin necesidad de eventos guionizados: inflación pospandemia, volatilidad energética, cadenas de suministro tensas y tasas de interés en ascenso.

### Países Jugables (12) + Amortiguador Global
La selección cubre los principales arquetipos económicos modernos:

| Arquetipo | Países | Reto Principal Inicial |
| :--- | :--- | :--- |
| **Superpotencias Globales** | Estados Unidos, China | Mantener hegemonía, gestionar deuda masiva o transición demográfica e industrial. |
| **Potencias Industriales Maduras** | Alemania, Reino Unido, Japón, España | Crecimiento lento, envejecimiento poblacional, dependencia energética y competitividad. |
| **Gigantes de Recursos y Energía** | Rusia, Arabia Saudí, Brasil, Colombia | Diversificar la economía, superar brechas de infraestructura y evitar la dependencia de materias primas. |
| **Emergentes de Alta Volatilidad / Manufactura** | Argentina, México | Controlar inflación/deuda crónica o capitalizar la integración comercial y el *nearshoring*. |

* **Entidad #13 — Resto del Mundo (RdM):** Un actor no jugable y abstracto que absorbe la oferta y demanda sobrante del planeta para cuadrar las balanzas comerciales reales. Su diseño permite **agregar nuevos países en el futuro** simplemente transfiriendo su peso económico desde el RdM.

---

## 4. Alcance Funcional del MVP

Para garantizar un producto terminable y estable, el MVP se enfoca en el motor **Económico-Estatal**.

### Incluido en el MVP (Simulación Activa)
1. **Economía Real (4 Sectores):** Primario/Energía, Industria/Manufactura, Servicios y Tecnología. Incluye cálculo mensual de PIB, inflación, desempleo, tasa de interés de referencia y tipo de cambio simplificado.
2. **Finanzas Públicas:** Impuestos (renta, consumo, corporativo), presupuesto estatal, emisión de deuda soberana, calificación crediticia y prima de riesgo país.
3. **Infraestructura como Cuello de Botella:** Tres índices nacionales (**Energía, Transporte/Logística y Telecomunicaciones**). Si la economía intenta crecer por encima de la capacidad instalada, aparecen sobrecostos, inflación y frenos al crecimiento.
4. **Inversión Pública y Privada:** El Estado puede invertir directamente en obras y servicios, pero también debe cultivar un "clima de inversión" (seguridad jurídica, impuestos, infraestructura) para atraer capital privado local y extranjero.
5. **Comercio Exterior Básico:** Balanza comercial entre los 12 países y el RdM, afectada por aranceles generales y competitividad cambiaria.
6. **Termómetro Social y Político:** Aprobación ciudadana y estabilidad social que reaccionan al poder adquisitivo, el desempleo, los impuestos y la calidad de los servicios públicos.

### Abstraído en el MVP (Reservado para Fases Posteriores)
* **Investigación y Desarrollo (I+D):** Representado únicamente como un porcentaje del presupuesto que incrementa gradualmente la productividad y el sector tecnológico.
* **Sistema Militar y Defensa:** Representado únicamente como gasto de defensa (mantiene disuasión y consume presupuesto, sin guerras activas ni diseño de unidades todavía).

---

## 5. Cómo Lograr que el Esfuerzo se Sienta Real (Anti-Planicie)

Para evitar que el juego se sienta como un simulador superficial, el MVP implementará cuatro reglas de diseño desde el día uno:

* **Inercia y retraso temporal:** Subir la inversión en infraestructura o educación no mejora el país al mes siguiente; toma trimestres o años en reflejarse, exigiendo planificación a mediano plazo.
* **Ninguna decisión es gratis (*Trade-offs*):** Bajar impuestos dispara la inversión privada, pero puede abrir un déficit fiscal que encarece la deuda. Imprimir dinero alivia la caja hoy, pero desata inflación en 6 meses.
* **Cuellos de botella visibles:** El jugador debe poder diagnosticar exactamente *por qué* su país no despega (ejemplo: *"Tu industria no crece por déficit energético y alto costo logístico"*).
* **Indicadores de calidad de vida:** Levantar un país no es solo subir el PIB; el tablero mostrará pobreza, poder adquisitivo real, estabilidad y competitividad para que el progreso se sienta humano y estructural.

---

## 6. Principios Técnicos de Arquitectura

* **100% *Data-Driven*:** Ningún país tiene reglas programadas a mano en el código. Todos los países se cargan desde archivos de configuración estructurados (JSON/YAML) con sus datos de 2022.
* **Motor Desacoplado (*Headless*):** Toda la lógica de simulación corre de forma independiente a la interfaz gráfica. Esto permite simular 10 años en segundos desde la consola para detectar errores de balance.
* **Interfaz de Tablero (*Dashboard*):** Prioridad absoluta a gráficas claras, desgloses de causas/efectos y controles responsivos por encima de mapas 3D o animaciones.

---

## 7. Criterios de Éxito del MVP (Definition of Done)

El MVP se considerará completo cuando se cumplan todas estas condiciones:
- [ ] Es posible seleccionar cualquiera de los 12 países y jugar una partida continua de 10 años (120 turnos mensuales) sin cierres inesperados ni valores numéricos rotos (`NaN`, infinito o hiperinflación involuntaria).
- [ ] Dos países con perfiles opuestos (por ejemplo, **Colombia** vs. **Alemania** o **Argentina** vs. **Estados Unidos**) obligan al jugador a usar estrategias claramente distintas para prosperar.
- [ ] El jugador puede rastrear en la interfaz por qué subió o bajó su PIB, su inflación y su aprobación ciudadana.
- [ ] Agregar un país #13 jugable solo requiere añadir su archivo de datos sin modificar el código del motor.