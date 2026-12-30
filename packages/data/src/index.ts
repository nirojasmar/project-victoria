import ARG from "../countries/ARG.json";
import BRA from "../countries/BRA.json";
import CHN from "../countries/CHN.json";
import COL from "../countries/COL.json";
import DEU from "../countries/DEU.json";
import ESP from "../countries/ESP.json";
import GBR from "../countries/GBR.json";
import JPN from "../countries/JPN.json";
import MEX from "../countries/MEX.json";
import RDM from "../countries/RDM.json";
import RUS from "../countries/RUS.json";
import SAU from "../countries/SAU.json";
import USA from "../countries/USA.json";
import EVENTS_2022 from "../events_2022.json";
import EVENTS_2022_2026 from "../events_2022_2026.json";
import DYNAMIC_EVENTS from "../dynamic_events.json";
import EVENTS_2000_ERA1 from "../events_2000_era1.json";
import NEWS_TEMPLATES from "../news_templates.json";
import RESOURCES from "../resources.json";
import REFORMS from "../reforms.json";
import REFORMS_LEGACY from "../reforms_legacy.json";
import MEGAPROJECTS from "../megaprojects.json";
import UNIQUE_MEGAPROJECTS from "../unique_megaprojects.json";
import TECH_ERAS_1_2 from "../tech_eras_1_2.json";
import STRATEGIC_RESOURCES from "../strategic_resources.json";
import MINISTERS_POOL from "../ministers_pool.json";
import WORLD_GEO_TOPO from "../geo/world_110m.topo.json";

/** Perfiles crudos de país, sin validar, para consumo estático desde bundlers. */
export const RAW_COUNTRY_PROFILES = Object.freeze([
  ARG,
  BRA,
  CHN,
  COL,
  DEU,
  ESP,
  GBR,
  JPN,
  MEX,
  RDM,
  RUS,
  SAU,
  USA,
] as const);

/** Catálogo crudo de eventos históricos de 2022, sin validar. */
export const RAW_EVENTS_2022: typeof EVENTS_2022 = EVENTS_2022;

/** Catálogo crudo de eventos históricos 2022–2026, sin validar. */
export const RAW_EVENTS_2022_2026: typeof EVENTS_2022_2026 = EVENTS_2022_2026;

/** Catálogo crudo de eventos dinámicos con decisiones, sin validar. */
export const RAW_DYNAMIC_EVENTS: typeof DYNAMIC_EVENTS = DYNAMIC_EVENTS;

/** Catálogo crudo de arcos icónicos del Año 2000 y cadenas sistémicas universales, sin validar. */
export const RAW_EVENTS_2000_ERA1: typeof EVENTS_2000_ERA1 = EVENTS_2000_ERA1;

/** Catálogo crudo de plantillas de noticias y ministerios, sin validar. */
export const RAW_NEWS_TEMPLATES: typeof NEWS_TEMPLATES = NEWS_TEMPLATES;

/** Catálogo crudo de los 8 recursos (4 primarios + 4 avanzados), sin validar. */
export const RAW_RESOURCE_CATALOG: typeof RESOURCES = RESOURCES;

/** Catálogo crudo de las 21 Reformas Macro de Capa 1 (6 categorías), sin validar. */
export const RAW_MACRO_REFORMS: typeof REFORMS = REFORMS;

/** Catálogo crudo de los 8 Megaproyectos Estratégicos de Capa 1, sin validar. */
export const RAW_MEGAPROJECTS: typeof MEGAPROJECTS = MEGAPROJECTS;

/** Catálogo crudo de las 28 Obras Únicas de Capa 2, sin validar. */
export const RAW_UNIQUE_MEGAPROJECTS: typeof UNIQUE_MEGAPROJECTS = UNIQUE_MEGAPROJECTS;

/** Catálogo crudo de tecnologías híbridas de Era I–II de Capa 2, sin validar. */
export const RAW_TECH_ERAS_1_2: typeof TECH_ERAS_1_2 = TECH_ERAS_1_2;

/** Catálogo crudo de los 5 recursos estratégicos de Capa 2, sin validar. */
export const RAW_STRATEGIC_RESOURCES: typeof STRATEGIC_RESOURCES = STRATEGIC_RESOURCES;

/** Catálogo crudo legacy de 18 leyes de reforma de Fase 4 (transición hasta Ola 3/4). */
export const RAW_REFORM_LAWS: typeof REFORMS_LEGACY = REFORMS_LEGACY;

/** Pool crudo de candidatos a ministros para las 5 carteras (transición hasta Ola 3/4). */
export const RAW_MINISTERS_POOL: typeof MINISTERS_POOL = MINISTERS_POOL;

/** Cartografía Natural Earth 110m en TopoJSON (offline), sin validar. */
export const RAW_WORLD_GEO_TOPO: typeof WORLD_GEO_TOPO = WORLD_GEO_TOPO;
