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
