# Hoja de Ruta del Proyecto (Roadmap)

Esta hoja de ruta divide el desarrollo en fases incrementales. Cada fase cierra con un entregable funcional y verificable, asegurando que la complejidad se agregue sobre cimientos ya probados.

---

## Fase 0: Cimientos, Diseño Matemático y Datos (Pre-producción)
**Objetivo:** Definir las reglas del mundo antes de escribir la interfaz o sistemas complejos.

* **Elección del Stack Tecnológico:** Seleccionar lenguaje del motor de simulación (ej. Rust, C# o TypeScript) y tecnología de interfaz (ej. Godot, Electron/Web o Unity).
* **Modelo Económico Base:** Documentar las fórmulas matemáticas de crecimiento sectorial, recaudación fiscal, interés de deuda, inflación y saturación de infraestructura.
* **Esquema de Datos 2022:** Crear la estructura estándar (JSON/YAML) para definir un país (~25 a 30 variables clave).
* **Recopilación de Datos Reales:** Llenar los perfiles iniciales de enero de 2022 para los 12 países jugables + el bloque "Resto del Mundo" (RdM).

**Entregable:** Repositorio configurado, documento de fórmulas y 13 archivos de datos listos para cargar.

---

## Fase 1: El Motor *Headless* — Simulación de 1 País
**Objetivo:** Lograr que un solo país funcione de forma coherente en la terminal, sin gráficos.

* Implementar el bucle de **tick mensual** y el gestor de estado global.
* Programar los módulos de:
  * Producción y crecimiento por los 4 sectores.
  * Presupuesto estatal, impuestos y emisión/pago de deuda.
  * Construcción y desgaste de infraestructura (Energía, Transporte, Telecomunicaciones).
  * Clima de inversión, inflación, desempleo y aprobación ciudadana.
* **Pruebas de Estrés:** Ejecutar simulaciones automáticas de 120 meses sin intervención y con decisiones extremas (ej. impuestos al 90% o deuda descontrolada) para calibrar fórmulas y evitar explosiones numéricas.

**Entregable:** Ejecutable de consola capaz de simular 10 años de cualquier país y exportar reportes CSV/JSON con la evolución de sus indicadores.

---

## Fase 2: Mundo Interconectado e IA Básica
**Objetivo:** Hacer que los 12 países y el RdM interactúen económicamente entre sí.

* **Motor de Comercio Exterior:** Calcular exportaciones, importaciones, balanza comercial y efecto de aranceles entre las 13 entidades cada mes.
* **Choques Globales Base:** Incorporar dinámicas de mercado compartidas (ej. variación en el precio global de la energía y tasas de interés internacionales).
* **IA Económica v1 (Basada en Reglas):** Darle a los 11 países controlados por la computadora una lógica sensata de supervivencia (controlar inflación, evitar el impago de deuda, invertir si la infraestructura se satura).
* **Calibración Global:** Verificar que el PIB mundial y el comercio se mantengan estables durante simulaciones de 10 a 20 años.

**Entregable:** Simulación mundial completa corriendo en consola con los 12 países + RdM interactuando.

---

## Fase 3: Interfaz Jugable / Dashboard (Cierre del MVP — v0.1)
**Objetivo:** Conectar el motor a una interfaz limpia para que el juego sea genuinamente divertido de jugar y probar.

* **Pantalla de Selección de País:** Vista comparativa de los 12 países en 2022 con sus fortalezas y crisis iniciales.
* **Tablero Principal (*Dashboard*):** Resumen ejecutivo con KPIs clave (PIB, inflación, déficit, deuda/PIB, desempleo, aprobación) y control de tiempo (pausar, avanzar mes, velocidades).
* **Paneles de Gestión:**
  * *Economía e Impuestos:* Sliders de impuestos, tasas y seguimiento sectorial.
  * *Presupuesto e Infraestructura:* Asignación de gasto público y proyectos de mejora en Energía, Transporte y Telecomunicaciones.
  * *Comercio y Ranking:* Balanza comercial y tabla comparativa frente a los otros 11 países.
* **Transparencia de Causa y Efecto:** *Tooltips* explicativos que desglosen por qué cambia cada número (ej. *"Inflación +0.4%: Déficit energético +0.2%, Emisión monetaria +0.2%"*).
* **Sistema de Guardado/Carga** y gráficas históricas de evolución.

**Entregable:** **MVP v0.1 Jugable.** Primera versión completa para sesiones de prueba largas y ajuste de balance.

---

## Fase 4: Profundidad Socioeconómica y Política (v0.2 – v0.3)
**Objetivo:** Elevar el realismo interno para que gobernar implique negociar, reformar y administrar recursos específicos.

* **Mercados de Bienes Estratégicos:** Desglosar la economía en recursos clave (petróleo/gas, electricidad, alimentos, acero, semiconductores, manufactura avanzada) con precios globales dinámicos.
* **Política Interna y Reformas:** Sistema de leyes y reformas estructurales (laboral, pensional, educativa, regulatoria) con costos políticos, grupos de interés y ciclos electorales.
* **Infraestructura y Proyectos Concretos:** Pasar de índices abstractos a megaproyectos con tiempo de construcción y costo de mantenimiento (puertos, refinerías, redes ferroviarias, plantas nucleares/renovables).
* **Diplomacia Económica:** Tratados de libre comercio, sanciones económicas dirigidas y alianzas comerciales.

---

## Fase 5: Investigación, Industria de Defensa y Diseñador Modular (v0.4 – v0.5)
**Objetivo:** Integrar el sistema científico y el componente militar inspirado en el diseño de naves de *Stellaris*.

* **Sistema de I+D Aplicada:** Árbol o red tecnológica en ramas civiles y militares (propulsión, materiales, sensores, IA, energía, ciberseguridad) impulsado por inversión estatal, universidades y sector privado.
* **Diseñador Modular de Armamento:**
  * Creación de plantillas propias para unidades modernas (vehículos blindados, aviones de combate, drones, buques de guerra, sistemas antiaéreos).
  * Cada componente (motor, radar, blindaje, armamento) tendrá costo de producción, consumo de recursos estratégicos, mantenimiento y requisitos tecnológicos.
* **Complejo Industrial-Militar:** Las fábricas del país producen tus diseños (o puedes comprar equipamiento extranjero si tu industria no da abasto).
* **Logística y Conflictos:** Doctrinas militares, presupuestos de mantenimiento realistas (donde una guerra mal financiada quiebra la economía) y resolución estratégica de conflictos.

---

## Fase 6: Expansión Global y Pulido Visual (v1.0)
**Objetivo:** Escalar el mundo y elevar la presentación final.

* **Expansión de Países:** Añadir nuevos países jugables (recortando su peso del RdM) y herramientas de validación de datos.
* **Mapa Interactivo 2D:** Mapa geopolítico con capas visuales (PIB per cápita, rutas comerciales, alianzas, infraestructura, zonas de conflicto).
* **Soporte para *Modding*:** Documentar el formato de archivos de países, bienes, tecnologías y componentes militares para crear escenarios alternativos (ej. 1991, 2008 o futuros alternativos).