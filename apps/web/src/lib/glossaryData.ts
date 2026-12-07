/**
 * Glosario de conceptos del simulador. Cada entrada explica la métrica o
 * mecánica en lenguaje llano; la UI sólo presenta estos datos.
 */

export type GlossaryCategory =
  | "economia"
  | "finanzas_publicas"
  | "comercio_mundial"
  | "estado_sociedad"
  | "mecanicas";

export interface GlossaryTerm {
  id: string;
  term: string;
  category: GlossaryCategory;
  summary: string;
  details: string;
  /** Sinónimos y términos alternativos para la búsqueda. */
  keywords: string[];
}

export const GLOSSARY_CATEGORY_LABELS: Record<GlossaryCategory, string> = {
  economia: "Economía y moneda",
  finanzas_publicas: "Finanzas públicas",
  comercio_mundial: "Comercio y mundo",
  estado_sociedad: "Estado y sociedad",
  mecanicas: "Mecánicas del juego",
};

export const GLOSSARY_TERMS: readonly GlossaryTerm[] = [
  {
    id: "gdp",
    term: "PIB",
    category: "economia",
    summary: "Valor de todos los bienes y servicios producidos por el país en un año.",
    details:
      "En el juego se muestra en miles de millones de USD. Su crecimiento depende de la inversión, el consumo, el comercio y los shocks. Un PIB mayor amplía la recaudación, pero también puede elevar las importaciones.",
    keywords: ["producto interno bruto", "crecimiento", "economia", "output", "pib real"],
  },
  {
    id: "inflation",
    term: "Inflación",
    category: "economia",
    summary: "Aumento sostenido de los precios; se mide como tasa anual.",
    details:
      "Una inflación alta erosiona el poder de compra y la aprobación. Se controla con la tasa de interés y la disciplina fiscal, pero subir demasiado la tasa puede frenar el crecimiento y el empleo.",
    keywords: ["precios", "ipc", "costo de vida", "tasa anual", "inflacion"],
  },
  {
    id: "nominal-rate",
    term: "Tasa de interés nominal",
    category: "economia",
    summary: "Tasa que fija el banco central para prestar dinero, expresada en porcentaje anual.",
    details:
      "Es la principal herramienta de política monetaria. Una tasa más alta enfría el crédito y la inflación; una tasa más baja estimula la inversión. Sus efectos llegan con retraso y afectan el costo de la deuda.",
    keywords: ["banco central", "politica monetaria", "tasa de politica", "interes nominal"],
  },
  {
    id: "real-rate",
    term: "Tasa de interés real",
    category: "economia",
    summary: "Tasa nominal menos inflación: mide el rendimiento real del ahorro y el costo real del crédito.",
    details:
      "Si la inflación supera la tasa nominal, la tasa real es negativa y el crédito se abarata en términos reales, lo que puede reactivar la economía pero también alimentar la inflación.",
    keywords: ["tasa real", "rendimiento real", "fisher", "costo real del credito"],
  },
  {
    id: "unemployment",
    term: "Desempleo",
    category: "economia",
    summary: "Porcentaje de la población activa que busca trabajo y no lo encuentra.",
    details:
      "Sube con las recesiones y los despidos, y baja con la inversión y el crecimiento. Un desempleo alto reduce el consumo y la aprobación del gobierno.",
    keywords: ["empleo", "paro", "trabajo", "mercado laboral", "desocupacion"],
  },
  {
    id: "informality",
    term: "Informalidad",
    category: "economia",
    summary: "Proporción del empleo que queda fuera de la regulación y la protección social.",
    details:
      "Una informalidad alta reduce la base tributaria y la productividad. Las reformas y la formalización mejoran la recaudación, pero suelen tardar en dar resultados.",
    keywords: ["empleo informal", "informalidad laboral", "economia sumergida", "recaudacion"],
  },
  {
    id: "investment-climate",
    term: "Clima de inversión",
    category: "economia",
    summary: "Índice de 0 a 100 que resume qué tan atractivo es invertir en el país.",
    details:
      "Depende de la seguridad, la infraestructura, la estabilidad política y los modificadores estructurales. Un clima bajo encarece el capital y frena el crecimiento futuro.",
    keywords: ["inversion", "confianza empresarial", "clima de negocios", "capital"],
  },
  {
    id: "fiscal-balance",
    term: "Saldo fiscal",
    category: "finanzas_publicas",
    summary: "Diferencia entre los ingresos y los gastos del gobierno en un período.",
    details:
      "Un saldo negativo es déficit y obliga a endeudarse; un saldo positivo es superávit y permite reducir deuda. Se muestra en miles de millones USD (MM US$) por semana.",
    keywords: ["deficit", "superavit", "presupuesto", "balance fiscal", "saldo presupuestario"],
  },
  {
    id: "debt-gdp",
    term: "Deuda / PIB",
    category: "finanzas_publicas",
    summary: "Deuda pública total expresada como porcentaje del PIB anual.",
    details:
      "Es la medida estándar de solvencia. Cuanto más alta, mayor la prima de riesgo y más caro refinanciar. Si supera los umbrales de crisis, el país puede entrar en default.",
    keywords: ["deuda publica", "solvencia", "endeudamiento", "deuda sobre pib"],
  },
  {
    id: "risk-premium",
    term: "Prima de riesgo",
    category: "finanzas_publicas",
    summary: "Sobrecosto que exigen los inversores por prestarle al país frente a un activo seguro.",
    details:
      "Se expresa en puntos base o porcentaje. Sube con el déficit, la deuda y la inestabilidad, y encarece toda la deuda nueva y renovada.",
    keywords: ["spread", "riesgo pais", "emisor", "costo de financiamiento"],
  },
  {
    id: "bond-10y",
    term: "Bono a 10 años",
    category: "finanzas_publicas",
    summary: "Rendimiento de la deuda soberana a diez años, referencia del costo de financiamiento.",
    details:
      "Cuando su rendimiento sube, el Estado paga más intereses y el sector privado enfrenta tasas más altas. Refleja la confianza de los mercados en la solvencia.",
    keywords: ["rendimiento", "yield", "bono soberano", "deuda de largo plazo", "tasa a 10 anos"],
  },
  {
    id: "credit-rating",
    term: "Calificación crediticia (S&P)",
    category: "finanzas_publicas",
    summary: "Nota que asigna S&P a la capacidad de pago del país, de AAA a D.",
    details:
      "Una nota menor eleva la prima de riesgo y puede excluir al país de ciertos fondos. Los recortes suelen llegar tras deterioros fiscales o políticos sostenidos.",
    keywords: ["rating", "standard and poors", "calificacion", "grado de inversion", "nota crediticia"],
  },
  {
    id: "trade-balance",
    term: "Balanza comercial",
    category: "comercio_mundial",
    summary: "Diferencia entre exportaciones e importaciones de bienes y servicios.",
    details:
      "Un superávit suma divisas; un déficit las resta y presiona el tipo de cambio y las reservas. Depende de la competitividad, los precios internacionales y la demanda interna.",
    keywords: ["exportaciones", "importaciones", "superavit comercial", "deficit comercial", "balanza"],
  },
  {
    id: "tariff",
    term: "Arancel medio",
    category: "comercio_mundial",
    summary: "Promedio de impuestos aplicados a los productos importados.",
    details:
      "Aranceles altos protegen la producción local pero encarecen el consumo y pueden provocar represalias. Aranceles bajos abren el mercado y exponen a los sectores menos competitivos.",
    keywords: ["arancel", "tarifa", "proteccionismo", "comercio exterior", "importaciones"],
  },
  {
    id: "exchange-rate",
    term: "Tipo de cambio (índice base 100)",
    category: "comercio_mundial",
    summary: "Precio relativo de la moneda local frente a una canasta de referencia, con base 100.",
    details:
      "Un índice mayor implica una moneda local más depreciada: abarata exportar, encarece importar y puede elevar la inflación importada. Un índice menor implica apreciación: abarata importar y encarece exportar.",
    keywords: ["divisa", "moneda", "depreciacion", "apreciacion", "tipo de cambio real", "fx"],
  },
  {
    id: "reserves",
    term: "Reservas internacionales",
    category: "comercio_mundial",
    summary: "Activos en divisas que el país usa para sostener su moneda y pagar importaciones.",
    details:
      "Reservas bajas limitan la capacidad de responder a shocks externos o a una corrida cambiaria. Se acumulan con superávits y entradas de capital.",
    keywords: ["reservas", "divisas", "colchon externo", "banco central", "liquidez internacional"],
  },
  {
    id: "energy-infra",
    term: "Infraestructura energética",
    category: "estado_sociedad",
    summary: "Índice de 0 a 100 sobre la capacidad y confiabilidad del suministro de energía.",
    details:
      "Una red deficiente provoca cortes, encarece la producción y reduce la inversión. Mejorarla requiere gasto público o reformas que compiten con otras prioridades.",
    keywords: ["energia", "electricidad", "red electrica", "cortes", "infraestructura"],
  },
  {
    id: "transport-infra",
    term: "Infraestructura de transporte",
    category: "estado_sociedad",
    summary: "Índice de 0 a 100 sobre carreteras, puertos, ferrocarriles y logística.",
    details:
      "Afecta el costo de mover bienes y la competitividad exportadora. La inversión tarda en madurar, pero eleva el crecimiento potencial.",
    keywords: ["transporte", "carreteras", "puertos", "logistica", "infraestructura vial"],
  },
  {
    id: "telecom-infra",
    term: "Infraestructura de telecomunicaciones",
    category: "estado_sociedad",
    summary: "Índice de 0 a 100 sobre conectividad y acceso a redes de datos.",
    details:
      "Una mejor conectividad mejora la productividad y la formalización. Es clave para servicios modernos y para la coordinación del sector público.",
    keywords: ["telecomunicaciones", "internet", "conectividad", "redes", "digital"],
  },
  {
    id: "security-index",
    term: "Índice de Seguridad",
    category: "estado_sociedad",
    summary: "Índice de 0 a 100 que mide orden público y ausencia de violencia.",
    details:
      "La inseguridad desalienta la inversión, encarece la logística y reduce la aprobación. Los modificadores estructurales pueden deprimirlo durante años.",
    keywords: ["seguridad", "violencia", "orden publico", "crimen", "conflicto"],
  },
  {
    id: "approval",
    term: "Aprobación gubernamental",
    category: "estado_sociedad",
    summary: "Porcentaje de la población que aprueba la gestión del gobierno.",
    details:
      "Sube con el crecimiento, el empleo y la estabilidad, y cae con la inflación, la inseguridad y los escándalos. Una aprobación muy baja aumenta el riesgo político.",
    keywords: ["aprobacion", "popularidad", "gobierno", "opinion publica", "respaldo"],
  },
  {
    id: "social-stability",
    term: "Estabilidad social",
    category: "estado_sociedad",
    summary: "Índice de 0 a 100 sobre cohesión social y riesgo de protestas o conflictos.",
    details:
      "Cae con la desigualdad, el desempleo y la represión, y sube con servicios públicos eficaces. Una estabilidad baja amplifica los shocks y dificulta gobernar.",
    keywords: ["estabilidad", "conflicto social", "protestas", "cohesion", "paz social"],
  },
  {
    id: "structural-modifiers",
    term: "Modificadores estructurales (crippling debuffs)",
    category: "mecanicas",
    summary: "Condiciones de larga duración que lastran la economía o la seguridad de un país.",
    details:
      "Cada modificador tiene una severidad y efectos sobre el clima de inversión, el crecimiento, la seguridad, la recaudación o el transporte. Algunos son removibles mediante reformas y objetivos del Journal; otros permanecen durante toda la partida.",
    keywords: ["crippling debuff", "debilidad estructural", "modificador", "lastre", "reforma"],
  },
  {
    id: "journal",
    term: "Journal de objetivos",
    category: "mecanicas",
    summary: "Registro de metas y compromisos que guían la partida y desbloquean reformas.",
    details:
      "Algunos objetivos permiten eliminar modificadores estructurales o mejorar indicadores. El Journal muestra el progreso y las condiciones pendientes, sin alterar por sí mismo la economía.",
    keywords: ["objetivos", "misiones", "diario", "metas", "progreso", "journal"],
  },
  {
    id: "acute-crisis",
    term: "Crisis agudas",
    category: "mecanicas",
    summary: "Episodios severos, como una corrida cambiaria o una recesión profunda, con efectos inmediatos.",
    details:
      "Se disparan cuando indicadores como la deuda, la inflación o la estabilidad cruzan umbrales. Exigen decisiones rápidas y pueden encadenarse si no se corrigen las causas.",
    keywords: ["crisis", "shock", "emergencia", "corrida", "recesion", "umbral"],
  },
  {
    id: "sovereign-default",
    term: "Default soberano",
    category: "mecanicas",
    summary: "Suspensión del pago de la deuda pública; una condición de derrota.",
    details:
      "Ocurre si la deuda y la prima de riesgo superan los umbrales de crisis sin corregirse. Cierra el acceso a financiamiento y suele terminar la partida.",
    keywords: ["default", "cesacion de pagos", "quiebra", "derrota", "impago"],
  },
  {
    id: "difficulty",
    term: "Dificultad (Fácil, Estándar, Realista)",
    category: "mecanicas",
    summary: "Ajuste previo a la partida que cambia la severidad de los shocks y el margen de maniobra.",
    details:
      "Fácil atenúa shocks externos y da mayor margen fiscal; Estándar usa el balance base; Realista endurece los shocks, reduce la tolerancia de los mercados a la deuda y acelera el desgaste político. No cambia los datos del país, sólo los multiplicadores de la simulación.",
    keywords: ["dificultad", "facil", "estandar", "realista", "modo de juego", "balance"],
  },
];

/** Normaliza texto para búsquedas sin distinguir mayúsculas ni tildes. */
export function normalizeGlossaryText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** Filtra el catálogo por consulta libre y categoría opcional. */
export function filterGlossaryTerms(
  query: string,
  category: GlossaryCategory | "all" = "all",
): readonly GlossaryTerm[] {
  const needle = normalizeGlossaryText(query);
  return GLOSSARY_TERMS.filter((entry) => {
    if (category !== "all" && entry.category !== category) {
      return false;
    }
    if (needle.length === 0) {
      return true;
    }
    return normalizeGlossaryText(
      [entry.term, GLOSSARY_CATEGORY_LABELS[entry.category], entry.summary, entry.details, ...entry.keywords].join(" "),
    ).includes(needle);
  });
}
