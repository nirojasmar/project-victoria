import type { DashboardTab } from "../store/useGameStore";

export type TourPlacement = "top" | "bottom" | "left" | "right";

export interface TabTourStep {
  id: string;
  /** Debe coincidir con el atributo `data-tour-id` del elemento resaltado. */
  targetId: string;
  title: string;
  body: string;
  placement?: TourPlacement;
}

/** Micro-recorridos contextuales por pestaña; 2–3 pasos cada uno. */
export const TAB_TOUR_STEPS: Record<DashboardTab, readonly TabTourStep[]> = {
  overview: [
    {
      id: "kpis",
      targetId: "kpi-strip",
      title: "Indicadores clave",
      body: "PIB, inflación, desempleo, deuda, saldo fiscal, seguridad, aprobación y estabilidad. Pulsa cualquier tarjeta para ver qué provocó su último cambio.",
      placement: "bottom",
    },
    {
      id: "alerts",
      targetId: "overview-alerts",
      title: "Alertas del mes",
      body: "Diagnóstico automático de cuellos de botella, inflación, reservas y aprobación. Revisa esta columna antes de avanzar la semana.",
      placement: "bottom",
    },
    {
      id: "time",
      targetId: "top-bar",
      title: "Política y tiempo",
      body: "Ajusta políticas en sus pestañas, aplica los cambios y avanza con +1 Sem o +4 Sem. Play y las velocidades 1x/2x/4x automatizan el reloj.",
      placement: "bottom",
    },
  ],
  inbox: [
    {
      id: "messages",
      targetId: "inbox-messages",
      title: "Bandeja y detalle",
      body: "Selecciona un mensaje para leerlo. Los eventos pendientes muestran sus opciones y consecuencias en el panel derecho.",
      placement: "bottom",
    },
    {
      id: "filters",
      targetId: "inbox-filters",
      title: "Filtros",
      body: "Filtra por ministerios, eventos, crisis, exterior o noticias. El contador de la pestaña marca los mensajes sin leer.",
      placement: "bottom",
    },
  ],
  economy: [
    {
      id: "sliders",
      targetId: "economy-sliders",
      title: "Impuestos y política monetaria",
      body: "Mueve los sliders o escribe valores decimales exactos. Los cambios quedan en borrador hasta que avances la semana.",
      placement: "bottom",
    },
    {
      id: "preview",
      targetId: "economy-preview",
      title: "Previsión de impacto",
      body: "Con cambios pendientes verás aquí la previsión de ingresos, gasto, saldo, aprobación y postura monetaria antes de aplicarlos.",
      placement: "top",
    },
    {
      id: "climate",
      targetId: "economy-tab",
      title: "Clima de inversión",
      body: "El desglose inferior muestra informalidad, clima de inversión y sus pilares: estabilidad, infraestructura, impuestos, riesgo y educación.",
      placement: "top",
    },
  ],
  budget: [
    {
      id: "sliders",
      targetId: "budget-sliders",
      title: "Asignación presupuestaria",
      body: "Reparte el gasto por partidas en % del PIB. El total debe mantenerse dentro del rango válido o el motor lo ajustará al aplicarlo.",
      placement: "bottom",
    },
    {
      id: "preview",
      targetId: "budget-preview",
      title: "Previsión de impacto",
      body: "Antes de aplicar el borrador, aquí se estiman ingresos, gastos, saldo fiscal y efectos direccionales sobre la economía.",
      placement: "top",
    },
    {
      id: "infrastructure",
      targetId: "budget-tab",
      title: "Fiscal e infraestructura",
      body: "El resumen fiscal y los paneles de infraestructura muestran el efecto del gasto sobre deuda, servicios y productividad.",
      placement: "top",
    },
  ],
  resources: [
    {
      id: "overview",
      targetId: "resources-overview",
      title: "Recursos y estímulos indirectos",
      body: "Los ocho recursos se agrupan en primarios y avanzados. Revisa su estado antes de ajustar estímulos o aranceles.",
      placement: "bottom",
    },
    {
      id: "cards",
      targetId: "resources-cards",
      title: "Producción, demanda y comercio",
      body: "Cada recurso muestra producción local, demanda interna, balance con comercio neto, precio global base 100 y alertas de escasez de insumos.",
      placement: "top",
    },
    {
      id: "preview",
      targetId: "resources-preview",
      title: "Previsión de impacto",
      body: "Mueve subsidios, postura regulatoria o aranceles específicos. Con cambios en borrador verás aquí el efecto estimado antes de aplicarlo.",
      placement: "top",
    },
  ],
  congress: [
    {
      id: "header",
      targetId: "congress-header",
      title: "Composición parlamentaria",
      body: "Consulta el régimen, las próximas elecciones y los escaños, ideología y lealtad de cada facción en las cámaras.",
      placement: "bottom",
    },
    {
      id: "bill",
      targetId: "congress-bill",
      title: "Proyecto de ley activo",
      body: "Sigue las etapas de tramitación, la proyección de voto con su desglose causal y las concesiones o sobornos disponibles.",
      placement: "top",
    },
    {
      id: "catalog",
      targetId: "congress-catalog",
      title: "Catálogo de reformas",
      body: "Revisa las alternativas de cada área, sus efectos y costes, y presenta una nueva reforma cuando no haya otra en tramitación.",
      placement: "top",
    },
  ],
  trade: [
    {
      id: "panel",
      targetId: "trade-panel",
      title: "Comercio exterior",
      body: "Exportaciones, importaciones, balanza, tipo de cambio y reservas internacionales de tu país en un solo panel.",
      placement: "bottom",
    },
    {
      id: "tariff",
      targetId: "trade-tariff",
      title: "Arancel medio",
      body: "Protege la producción local o abre el comercio. El cambio queda en borrador y se aplica al avanzar la semana.",
      placement: "top",
    },
  ],
  journal: [
    {
      id: "modifiers",
      targetId: "journal-modifiers",
      title: "Modificadores estructurales",
      body: "Lastres y bonificaciones permanentes del país. Algunos objetivos del Journal permiten retirarlos al completarse.",
      placement: "bottom",
    },
    {
      id: "objectives",
      targetId: "journal-objectives",
      title: "Objetivos del Journal",
      body: "Cada objetivo muestra progreso, condiciones y recompensas. Mantener sus métricas en rango durante las semanas requeridas los completa.",
      placement: "top",
    },
    {
      id: "security",
      targetId: "journal-tab",
      title: "Seguridad interior",
      body: "El índice de seguridad y su objetivo de equilibrio dependen de defensa, justicia, educación, estabilidad y conflicto interno.",
      placement: "top",
    },
  ],
  charts: [
    {
      id: "controls",
      targetId: "charts-controls",
      title: "Indicador y comparación",
      body: "Elige la serie macro y un país con el que comparar. Los datos y unidades vienen directamente del motor.",
      placement: "bottom",
    },
    {
      id: "macro",
      targetId: "charts-macro",
      title: "Evolución histórica",
      body: "La serie principal se actualiza cada semana. Desplázate o haz zoom dentro del gráfico para explorar el histórico.",
      placement: "top",
    },
  ],
  cabinet: [
    {
      id: "passives",
      targetId: "cabinet-passives",
      title: "Bonos del gabinete",
      body: "La integridad y competencia medias y la ideología del gabinete influyen en el riesgo de escándalo y la negociación legislativa.",
      placement: "bottom",
    },
    {
      id: "ministries",
      targetId: "cabinet-ministries",
      title: "Carteras y mandatos",
      body: "Nombra ministros, elige su mandato y delega la cartera a la IA. Los ministros ajustan solo sus palancas cada 4 semanas y dejan memorandos en el Buzón.",
      placement: "top",
    },
  ],
};

/** Pasos del micro-recorrido de una pestaña. */
export function getTabTourSteps(tab: DashboardTab): readonly TabTourStep[] {
  return TAB_TOUR_STEPS[tab];
}

const STORAGE_KEY = "victoria_tab_tours_seen_v1";

/** Pestañas que tienen micro-recorrido definido. */
const TOUR_TABS: readonly DashboardTab[] = [
  "overview",
  "inbox",
  "economy",
  "budget",
  "resources",
  "congress",
  "trade",
  "journal",
  "charts",
  "cabinet",
];

/** Decisiones de la sesión: respaldo si localStorage lanza SecurityError. */
const memorySeen = new Set<DashboardTab>();
let storageWriteFailed = false;

function syncMemory(seen: ReadonlySet<DashboardTab>): void {
  memorySeen.clear();
  for (const tab of seen) memorySeen.add(tab);
}

function parseSeen(raw: string | null): Set<DashboardTab> {
  if (!raw) return new Set();
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) return new Set();
  return new Set(
    parsed.filter((value): value is DashboardTab =>
      TOUR_TABS.includes(value as DashboardTab),
    ),
  );
}

function readSeen(): Set<DashboardTab> {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return new Set(memorySeen);
  }
  // Si una escritura falló, la memoria de la sesión es más reciente que storage.
  if (storageWriteFailed) return new Set(memorySeen);
  try {
    const seen = parseSeen(raw);
    syncMemory(seen);
    return seen;
  } catch {
    // JSON corrupto: conservar lo decidido en memoria durante la sesión.
    return new Set(memorySeen);
  }
}

function writeSeen(seen: ReadonlySet<DashboardTab>): void {
  syncMemory(seen);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...seen]));
    storageWriteFailed = false;
  } catch {
    // Sin persistencia disponible: la decisión se conserva en memoria.
    storageWriteFailed = true;
  }
}

/** ¿El jugador ya completó u omitió el recorrido de esta pestaña? */
export function hasSeenTabTour(tab: DashboardTab): boolean {
  return readSeen().has(tab);
}

/** Marca la pestaña actual como vista. */
export function markTabTourSeen(tab: DashboardTab): void {
  const seen = readSeen();
  seen.add(tab);
  writeSeen(seen);
}

/** Marca todas las pestañas como vistas (botón «Saltar todo»). */
export function skipAllTabTours(): void {
  writeSeen(new Set(TOUR_TABS));
}

/** Reinicia todos los recorridos para volver a verlos. */
export function resetTabTours(): void {
  memorySeen.clear();
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    storageWriteFailed = false;
  } catch {
    // Sin persistencia disponible: la memoria de la sesión ya quedó limpia.
    storageWriteFailed = true;
  }
}
