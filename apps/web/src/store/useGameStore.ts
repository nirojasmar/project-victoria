import { create } from "zustand";
import { DEFAULT_DIFFICULTY, ENGINE_CONFIG, getActiveCrisisCountdowns } from "@victoria/engine";
import type {
  CabinetAction,
  CabinetPortfolioId,
  CyberAction,
  DiplomaticAction,
  CountryId,
  DifficultyLevel,
  DiscretePolicyPatch,
  LegislativeAction,
  PolicyDecisions,
  ResourceId,
  ResourcePolicy,
  SimulationMode,
  TechBranch,
  WorldHistorySeries,
  WorldMonthlyReport,
  WorldState,
} from "@victoria/engine";
import { createSimulationClient, SimulationClientError, type SimulationClient } from "../worker/simulationClient";
import type { MapLens } from "../components/map/mapStyle";
import type {
  ReformAction,
  SimulationSavePayload,
  SimulationStatePayload,
  StepMonthsPayload,
} from "../worker/protocol";
import {
  createInitialTutorialProgress,
  evaluateTutorialProgress,
  TUTORIAL_SCENARIO,
  type TutorialProgress,
  type TutorialSignal,
} from "../lib/tutorialScenario";

/** Semanas del objetivo MVP: 10 años × 48 semanas (Semana 0 = enero 2022). */
export const MVP_GOAL_WEEKS = 480;

export type GameScreen = "select_country" | "dashboard";
export type DashboardTab =
  | "overview"
  | "inbox"
  | "economy"
  | "budget"
  | "resources"
  | "congress"
  | "trade"
  | "journal"
  | "charts"
  | "cabinet";
export type SimulationSpeed = 1 | 2 | 3 | 4 | 5;

/** Datos necesarios para iniciar una partida nueva. */
export interface NewGameConfig {
  playerCountryId: CountryId;
  mode: SimulationMode;
  seed: string | number;
  /** Si se omite, se usa `DEFAULT_DIFFICULTY` ("standard"). */
  difficulty?: DifficultyLevel;
}

/** Metadatos que un guardado no incluye y el store conserva en memoria. */
export interface LoadGameMeta {
  playerCountryId?: CountryId;
  seed?: string | number;
}

export interface GameData {
  screen: GameScreen;
  playerCountryId: CountryId | null;
  mode: SimulationMode;
  seed: string | number;
  difficulty: DifficultyLevel;
  world: WorldState | null;
  history: WorldHistorySeries | null;
  /** Últimos `CAUSAL_LOG_MONTHS` informes, del más antiguo al más reciente. */
  causalLog: WorldMonthlyReport[];
  stagedPolicies: PolicyDecisions;
  isSimulating: boolean;
  isPlaying: boolean;
  speed: SimulationSpeed;
  activeTab: DashboardTab;
  activeLens: MapLens;
  focusedCountryId: CountryId | null;
  /** Pausa automáticamente el reloj al quedar un evento interactivo pendiente. */
  autoPauseOnEvent: boolean;
  error: string | null;
  /** Aviso persistente de fallo de autoguardado hasta que se descarta o se guarda con éxito. */
  autosaveError: string | null;
  /** Identificador de sesión: cambia al iniciar, cargar o reiniciar partida. */
  sessionId: number;
  /** Se alcanzó la semana 480 del MVP. */
  mvpGoalReached: boolean;
  /** El jugador vio el aviso y continúa en modo libre. */
  mvpGoalAcknowledged: boolean;
  /** Avances reales de `advanceMonths`; 0 tras iniciar o cargar partida. */
  simulationStepsApplied: number;
  /** Partida tutorial guiada activa (banner de misiones visible). */
  isTutorialMode: boolean;
  tutorialProgress: TutorialProgress;
}

export interface GameActions {
  startNewGame: (config: NewGameConfig) => Promise<void>;
  stagePolicyChange: (patch: PolicyDecisions) => void;
  stageResourcePolicy: (resourceId: ResourceId, patch: Partial<ResourcePolicy>) => void;
  resetResourcePolicies: () => void;
  applyLegislativeAction: (action: LegislativeAction) => Promise<void>;
  applyCabinetAction: (action: CabinetAction) => Promise<void>;
  resetStagedPolicies: () => void;
  /** Descarta sólo el borrador de una sección, preservando el de las demás. */
  resetStagedSection: (section: "economy" | "budget" | "trade" | "resources") => void;
  advanceMonths: (
    count: number,
    options?: { eventChoices?: Record<string, string> },
  ) => Promise<void>;
  setPlaying: (playing: boolean) => void;
  setSpeed: (speed: SimulationSpeed) => void;
  setActiveTab: (tab: DashboardTab) => void;
  setActiveLens: (lens: MapLens) => void;
  setFocusedCountryId: (countryId: CountryId | null) => void;
  selectTech: (branch: TechBranch, techId: string) => Promise<void>;
  startUniqueMegaproject: (definitionId: string, regionId?: string) => Promise<void>;
  applyDiplomaticAction: (action: DiplomaticAction) => Promise<void>;
  applyCyberAction: (action: CyberAction) => Promise<void>;
  setAutoPauseOnEvent: (enabled: boolean) => void;
  /** Registra un aviso persistente de fallo de autoguardado. */
  setAutosaveError: (error: string) => void;
  /** Descarta el aviso de autoguardado. */
  dismissAutosaveError: () => void;
  /** Envía la elección al motor y avanza la semana en la que se resuelve el evento. */
  resolveInboxEvent: (instanceId: string, optionId: string) => Promise<void>;
  /** Persiste en la sesión del motor que un mensaje fue leído. */
  markInboxRead: (messageId: string) => Promise<void>;
  /** Reanuda la partida tras el hito de 10 años en modo sandbox libre. */
  continueAfterMilestone: () => Promise<void>;
  loadFromSave: (payload: SimulationSavePayload, meta?: LoadGameMeta) => Promise<void>;
  exportSaveSnapshot: () => Promise<SimulationSavePayload | null>;
  /** Reconoce el aviso de la semana 480 y permite seguir avanzando manualmente. */
  acknowledgeMvpGoal: () => void;
  /** Devuelve el store a la selección de país y libera el cliente propio. */
  resetGame: () => void;
  /** Inicia la partida tutorial fija (COL, easy, seed tutorial-2022). */
  startTutorialGame: () => Promise<void>;
  /** Registra una interacción de UI relevante para las misiones del tutorial. */
  recordTutorialSignal: (signal: TutorialSignal) => void;
  /** Oculta el tutorial y deja seguir la misma partida libremente. */
  continueFreePlayFromTutorial: () => void;
  /** Envía un parche de palancas discretas de Capa 1 al motor. */
  applyDiscretePolicy: (patch: DiscretePolicyPatch) => Promise<void>;
  /** Inicia un megaproyecto en una región del país jugador. */
  startMegaproject: (regionId: string, definitionId: Parameters<NonNullable<SimulationClient["startMegaproject"]>>[0]["definitionId"]) => Promise<void>;
  /** Cancela un megaproyecto en obra. */
  cancelMegaproject: (regionId: string, instanceId: string) => Promise<void>;
  /** Inicia una Reforma Macro por ley del catálogo. */
  startReform: (lawId: string) => Promise<void>;
  /** Ejecuta una acción de la reforma activa (concesión, soborno o retirada). */
  reformAction: (action: ReformAction) => Promise<void>;
  /** Nombra o reemplaza un ministro v2 en su cartera. */
  appointMinister: (payload: {
    portfolio: CabinetPortfolioId;
    ministerId: string;
    mandate?: string;
    delegated?: boolean;
  }) => Promise<void>;
  /** Destituye al ministro titular de una cartera. */
  dismissMinister: (portfolio: CabinetPortfolioId) => Promise<void>;
  /** Cambia el mandato de una cartera v2. */
  setMinisterMandate: (portfolio: CabinetPortfolioId, mandate: string) => Promise<void>;
  /** Alterna la delegación de una cartera v2 al ministro IA. */
  setMinisterDelegation: (portfolio: CabinetPortfolioId, delegated: boolean) => Promise<void>;
  /** Consolida la transición de régimen si la deriva autocrática lo permite. */
  consolidateRegime: () => Promise<void>;
  /** Retrocede las medidas autoritarias y contiene la Guerra Civil. */
  rollbackAutocraticMeasures: () => Promise<void>;
  /** Resuelve directamente un evento interactivo pendiente sin avanzar el reloj. */
  resolveEvent: (instanceId: string, optionId: string) => Promise<void>;
  /** Avanza semanas usando `STEP_WEEKS` (o `STEP_MONTHS` si el cliente no lo expone). */
  stepWeeks: (count?: number) => Promise<void>;
}

export type GameState = GameData & GameActions;

const INITIAL_DATA: GameData = {
  screen: "select_country",
  playerCountryId: null,
  mode: "sandbox",
  seed: 42,
  difficulty: DEFAULT_DIFFICULTY,
  world: null,
  history: null,
  causalLog: [],
  stagedPolicies: {},
  isSimulating: false,
  isPlaying: false,
  speed: 1,
  activeTab: "overview",
  activeLens: "build",
  focusedCountryId: null,
  autoPauseOnEvent: true,
  error: null,
  autosaveError: null,
  sessionId: 0,
  mvpGoalReached: false,
  mvpGoalAcknowledged: false,
  simulationStepsApplied: 0,
  isTutorialMode: false,
  tutorialProgress: createInitialTutorialProgress(),
};

let activeClient: SimulationClient | null = null;
let ownsActiveClient = false;
/** Generación de sesión: descarta respuestas tardías de partidas anteriores. */
let sessionEpoch = 0;
/** Secuencia de `startNewGame`: en llamadas concurrentes gana la más reciente. */
let initRequestSeq = 0;
/** Avances `stepMonths` en curso dentro de la sesión actual. */
let pendingSteps = 0;

/**
 * Inyecta el cliente que usará el store (tests, integraciones) o lo libera con
 * `null`. El cliente inyectado lo libera quien lo crea; el store solo libera el suyo.
 */
export function setSimulationClient(client: SimulationClient | null): void {
  releaseOwnedClient();
  activeClient = client;
}

function releaseOwnedClient(): void {
  if (ownsActiveClient) {
    activeClient?.dispose();
  }
  activeClient = null;
  ownsActiveClient = false;
}

/** Un worker caído no puede recuperarse: se libera para recrearlo en el reintento. */
function releaseOwnedClientAfterFatal(error: unknown): void {
  if (ownsActiveClient && error instanceof SimulationClientError && error.fatal) {
    releaseOwnedClient();
  }
}

function requireClient(): SimulationClient {
  if (!activeClient) {
    activeClient = createSimulationClient();
    ownsActiveClient = true;
  }
  return activeClient;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Valida de forma segura que el país del guardado exista y sea jugable. */
function isPlayableSavedCountry(payload: SimulationSavePayload, countryId: CountryId): boolean {
  const countries = (payload as { world?: { countries?: unknown } } | null)?.world?.countries;
  if (!isRecord(countries)) {
    return false;
  }
  const country = countries[countryId];
  return isRecord(country) && country.playable === true;
}

function stateData(payload: SimulationStatePayload): Pick<GameData, "world" | "history" | "causalLog"> {
  return { world: payload.world, history: payload.history, causalLog: payload.causalLog };
}

/** Hay una decisión interactiva del jugador aún sin resolver. */
function hasPlayerPendingEvent(
  world: WorldState | null,
  playerCountryId: CountryId | null,
): boolean {
  return (
    world !== null &&
    playerCountryId !== null &&
    Array.isArray(world.pendingEvents) &&
    world.pendingEvents.some((event) => event.countryId === playerCountryId)
  );
}

/** El reloj no debe avanzar cuando la partida terminó o alcanzó el objetivo. */
function isTerminalStatus(world: WorldState | null): boolean {
  const status = world?.gameStatus?.status;
  return status !== undefined && status !== "playing";
}

type GetGameState = () => GameState;
type SetGameState = (
  partial: Partial<GameState> | ((state: GameState) => Partial<GameState>),
) => void;

/** Motivos de auto-pausa de Capa 1 derivados de cambios reales del mundo. */
function shouldAutoPauseAfterStep(
  previousWorld: WorldState | null,
  nextWorld: WorldState,
  playerCountryId: CountryId | null,
  difficulty: DifficultyLevel,
): boolean {
  if (!previousWorld || !playerCountryId) {
    return false;
  }
  if (hasPlayerPendingEvent(nextWorld, playerCountryId)) {
    return true;
  }
  const prevCountry = previousWorld.countries?.[playerCountryId];
  const nextCountry = nextWorld.countries?.[playerCountryId];
  if (!prevCountry || !nextCountry) {
    return false;
  }
  if (prevCountry.crises && nextCountry.crises) {
    const before = new Set(
      getActiveCrisisCountdowns(prevCountry.crises, ENGINE_CONFIG, difficulty)
        .filter((entry) => entry.status === "active")
        .map((entry) => entry.crisis),
    );
    const appeared = getActiveCrisisCountdowns(
      nextCountry.crises,
      ENGINE_CONFIG,
      difficulty,
    ).some((entry) => entry.status === "active" && !before.has(entry.crisis));
    if (appeared) return true;
  }
  const prevPolitics = previousWorld.politicsV2?.[playerCountryId] ?? prevCountry.politicsV2;
  const nextPolitics = nextWorld.politicsV2?.[playerCountryId] ?? nextCountry.politicsV2;
  if (nextPolitics?.civilWarActive && !prevPolitics?.civilWarActive) {
    return true;
  }
  if (
    prevPolitics &&
    nextPolitics &&
    prevPolitics.weeksUntilElection <= 1 &&
    nextPolitics.weeksUntilElection > 1
  ) {
    return true;
  }
  const completedBefore = new Set<string>();
  for (const region of prevCountry.regions ?? []) {
    for (const project of region.megaprojects) {
      if (project.phase === "completed") completedBefore.add(project.instanceId);
    }
  }
  for (const region of nextCountry.regions ?? []) {
    for (const project of region.megaprojects) {
      if (project.phase === "completed" && !completedBefore.has(project.instanceId)) {
        return true;
      }
    }
  }
  return false;
}

/** Ejecuta una acción v2 del cliente correlacionando la sesión activa. */
async function runClientStateAction(
  get: GetGameState,
  set: SetGameState,
  run: (client: SimulationClient) => Promise<SimulationStatePayload>,
): Promise<boolean> {
  if (!get().world) return false;
  const epoch = sessionEpoch;
  try {
    const payload = await run(requireClient());
    if (epoch !== sessionEpoch) return false;
    set({ ...stateData(payload), error: null });
    return true;
  } catch (error) {
    if (epoch !== sessionEpoch) return false;
    releaseOwnedClientAfterFatal(error);
    set({ error: describeError(error) });
    return false;
  }
}

/** Fusión inmutable de un parche de políticas sobre el borrador actual. */
function mergePolicies(current: PolicyDecisions, patch: PolicyDecisions): PolicyDecisions {
  const next: PolicyDecisions = { ...current };
  if (patch.taxRates) {
    next.taxRates = { ...current.taxRates, ...patch.taxRates };
  }
  if (patch.budgetPctGdp) {
    next.budgetPctGdp = { ...current.budgetPctGdp, ...patch.budgetPctGdp };
  }
  if (patch.centralBankRate !== undefined) {
    next.centralBankRate = patch.centralBankRate;
  }
  if (patch.avgTariffRate !== undefined) {
    next.avgTariffRate = patch.avgTariffRate;
  }
  if (patch.resourcePolicies) {
    const merged: Partial<Record<ResourceId, Partial<ResourcePolicy>>> = {
      ...(current.resourcePolicies ?? {}),
    };
    for (const [resourceId, policy] of Object.entries(patch.resourcePolicies)) {
      if (policy === undefined) continue;
      const id = resourceId as ResourceId;
      merged[id] = { ...(merged[id] ?? {}), ...policy };
    }
    next.resourcePolicies = merged;
  }
  if (patch.legislativeActions !== undefined) {
    next.legislativeActions = patch.legislativeActions;
  }
  if (patch.cabinetActions !== undefined) {
    next.cabinetActions = patch.cabinetActions;
  }
  return next;
}

/** Descarta sólo las claves cuyo valor sigue igual al enviado en la petición. */
function withoutEqualValues<T extends object>(
  current: T | undefined,
  submitted: Partial<T>,
): T | undefined {
  if (!current) {
    return undefined;
  }
  const next: Partial<T> = { ...current };
  for (const key of Object.keys(submitted) as Array<keyof T>) {
    if (next[key] === submitted[key]) {
      delete next[key];
    }
  }
  return Object.keys(next).length > 0 ? (next as T) : undefined;
}

/**
 * Quita del borrador los valores enviados, conservando las ediciones posteriores
 * hechas mientras la petición estaba en curso.
 */
function withoutSubmittedPolicies(
  current: PolicyDecisions,
  submitted: PolicyDecisions,
): PolicyDecisions {
  const next: PolicyDecisions = { ...current };
  if (
    submitted.centralBankRate !== undefined &&
    next.centralBankRate === submitted.centralBankRate
  ) {
    delete next.centralBankRate;
  }
  if (submitted.avgTariffRate !== undefined && next.avgTariffRate === submitted.avgTariffRate) {
    delete next.avgTariffRate;
  }
  if (submitted.taxRates) {
    const remaining = withoutEqualValues(next.taxRates, submitted.taxRates);
    if (remaining) {
      next.taxRates = remaining;
    } else {
      delete next.taxRates;
    }
  }
  if (submitted.budgetPctGdp) {
    const remaining = withoutEqualValues(next.budgetPctGdp, submitted.budgetPctGdp);
    if (remaining) {
      next.budgetPctGdp = remaining;
    } else {
      delete next.budgetPctGdp;
    }
  }
  if (submitted.resourcePolicies && next.resourcePolicies) {
    const remainingPolicies: Partial<Record<ResourceId, Partial<ResourcePolicy>>> = {
      ...next.resourcePolicies,
    };
    for (const [resourceId, submittedPolicy] of Object.entries(submitted.resourcePolicies)) {
      if (submittedPolicy === undefined) continue;
      const id = resourceId as ResourceId;
      const currentPolicy = remainingPolicies[id];
      if (!currentPolicy) continue;
      const remaining = withoutEqualValues(currentPolicy, submittedPolicy);
      if (remaining) {
        remainingPolicies[id] = remaining;
      } else {
        delete remainingPolicies[id];
      }
    }
    if (Object.keys(remainingPolicies).length > 0) {
      next.resourcePolicies = remainingPolicies;
    } else {
      delete next.resourcePolicies;
    }
  }
  if (submitted.legislativeActions !== undefined) {
    delete next.legislativeActions;
  }
  if (submitted.cabinetActions !== undefined) {
    delete next.cabinetActions;
  }
  return next;
}


async function performAdvance(
  get: GetGameState,
  set: SetGameState,
  count: number,
  options: { eventChoices?: Record<string, string> } | undefined,
  useStepWeeks: boolean,
): Promise<void> {
  const state = get();
  if (state.isSimulating || !state.world || !state.playerCountryId) {
    return;
  }
  if (isTerminalStatus(state.world) || !Number.isInteger(count) || count <= 0) {
    return;
  }
  if (
    state.autoPauseOnEvent &&
    !options?.eventChoices &&
    hasPlayerPendingEvent(state.world, state.playerCountryId)
  ) {
    set({ isPlaying: false });
    return;
  }

  set({ isSimulating: true, error: null });
  const staged = state.stagedPolicies;
  const epoch = sessionEpoch;
  const worldBefore = state.world;
  pendingSteps += 1;
  try {
    const request: StepMonthsPayload = {
      count,
      playerDecisions: { [state.playerCountryId]: staged },
      ...(options?.eventChoices ? { eventChoices: options.eventChoices } : {}),
    };
    const client = requireClient();
    const payload =
      useStepWeeks && typeof client.stepWeeks === "function"
        ? await client.stepWeeks(request)
        : await client.stepMonths(request);
    if (epoch !== sessionEpoch) {
      return;
    }
    pendingSteps = Math.max(0, pendingSteps - 1);
    set((current) => {
      const reachedGoal =
        !current.mvpGoalAcknowledged && payload.world.tick >= MVP_GOAL_WEEKS;
      const pauseForAutoPause =
        current.autoPauseOnEvent &&
        shouldAutoPauseAfterStep(
          worldBefore,
          payload.world,
          current.playerCountryId,
          current.difficulty,
        );
      return {
        ...stateData(payload),
        stagedPolicies: withoutSubmittedPolicies(current.stagedPolicies, staged),
        isSimulating: false,
        mvpGoalReached: current.mvpGoalReached || reachedGoal,
        simulationStepsApplied: current.simulationStepsApplied + 1,
        ...(current.isTutorialMode && current.playerCountryId
          ? {
              tutorialProgress: evaluateTutorialProgress({
                world: payload.world,
                playerCountryId: current.playerCountryId,
                progress: current.tutorialProgress,
              }),
            }
          : {}),
        ...(reachedGoal || pauseForAutoPause || isTerminalStatus(payload.world)
          ? { isPlaying: false }
          : {}),
      };
    });
  } catch (error) {
    if (epoch !== sessionEpoch) {
      return;
    }
    pendingSteps = Math.max(0, pendingSteps - 1);
    releaseOwnedClientAfterFatal(error);
    set({ isSimulating: false, isPlaying: false, error: describeError(error) });
  }
}

export const useGameStore = create<GameState>()((set, get) => ({
  ...INITIAL_DATA,

  startNewGame: async ({ playerCountryId, mode, seed, difficulty = DEFAULT_DIFFICULTY }) => {
    const epoch = sessionEpoch;
    const initSeq = ++initRequestSeq;
    set({ isSimulating: true, isPlaying: false, error: null });
    try {
      const payload = await requireClient().initWorld({ playerCountryId, mode, seed, difficulty });
      if (epoch !== sessionEpoch || initSeq !== initRequestSeq) {
        return;
      }
      // Sólo una partida nueva confirmada invalida respuestas en vuelo; un fallo
      // debe dejar que el avance pendiente se aplique para no desincronizar.
      sessionEpoch += 1;
      pendingSteps = 0;
      set({
        screen: "dashboard",
        playerCountryId,
        mode,
        seed,
        difficulty,
        ...stateData(payload),
        stagedPolicies: {},
        isSimulating: false,
        error: null,
        autosaveError: null,
        sessionId: get().sessionId + 1,
        mvpGoalReached: false,
        mvpGoalAcknowledged: false,
        simulationStepsApplied: 0,
        isTutorialMode: false,
        tutorialProgress: createInitialTutorialProgress(payload.world.tick),
      });
    } catch (error) {
      if (epoch !== sessionEpoch || initSeq !== initRequestSeq) {
        return;
      }
      releaseOwnedClientAfterFatal(error);
      set({ isSimulating: pendingSteps > 0, error: describeError(error) });
    }
  },

  stagePolicyChange: (patch) => {
    set((state) => ({ stagedPolicies: mergePolicies(state.stagedPolicies, patch) }));
    if ((patch.taxRates || patch.budgetPctGdp) && get().isTutorialMode) {
      get().recordTutorialSignal("policy-adjusted");
    }
  },

  stageResourcePolicy: (resourceId, patch) => {
    set((state) => ({
      stagedPolicies: mergePolicies(state.stagedPolicies, {
        resourcePolicies: { [resourceId]: patch },
      }),
    }));
  },

  resetResourcePolicies: () => {
    set((state) => {
      const next: PolicyDecisions = { ...state.stagedPolicies };
      delete next.resourcePolicies;
      return { stagedPolicies: next };
    });
  },

  applyLegislativeAction: async (action) => {
    const state = get();
    if (!state.world) return;
    const client = requireClient();
    if (!client.applyLegislativeAction) {
      set({ error: "El cliente de simulación no soporta acciones legislativas" });
      return;
    }
    const epoch = sessionEpoch;
    try {
      const payload = await client.applyLegislativeAction({ action });
      if (epoch !== sessionEpoch) return;
      set({ ...stateData(payload), error: null });
    } catch (error) {
      if (epoch !== sessionEpoch) return;
      releaseOwnedClientAfterFatal(error);
      set({ error: describeError(error) });
    }
  },

  applyCabinetAction: async (action) => {
    const state = get();
    if (!state.world) return;
    const client = requireClient();
    if (!client.applyCabinetAction) {
      set({ error: "El cliente de simulación no soporta acciones de gabinete" });
      return;
    }
    const epoch = sessionEpoch;
    try {
      const payload = await client.applyCabinetAction({ action });
      if (epoch !== sessionEpoch) return;
      set({ ...stateData(payload), error: null });
    } catch (error) {
      if (epoch !== sessionEpoch) return;
      releaseOwnedClientAfterFatal(error);
      set({ error: describeError(error) });
    }
  },

  resetStagedPolicies: () => {
    set({ stagedPolicies: {} });
  },

  resetStagedSection: (section) => {
    set((state) => {
      const next: PolicyDecisions = { ...state.stagedPolicies };
      if (section === "economy") {
        delete next.centralBankRate;
        delete next.taxRates;
      } else if (section === "budget") {
        delete next.budgetPctGdp;
      } else if (section === "resources") {
        delete next.resourcePolicies;
      } else {
        delete next.avgTariffRate;
      }
      return { stagedPolicies: next };
    });
  },

  advanceMonths: (count, options) => performAdvance(get, set, count, options, false),

  stepWeeks: (count = 1) => performAdvance(get, set, count, undefined, true),

  setPlaying: (playing) => {
    const { world, playerCountryId, mvpGoalReached, autoPauseOnEvent } = get();
    if (playing && (!world || isTerminalStatus(world))) {
      return;
    }
    if (playing && autoPauseOnEvent && hasPlayerPendingEvent(world, playerCountryId)) {
      return;
    }
    if (playing && mvpGoalReached) {
      set({ isPlaying: true, mvpGoalAcknowledged: true });
      return;
    }
    set({ isPlaying: playing });
  },

  setActiveLens: (activeLens) => {
    set({ activeLens });
  },

  setFocusedCountryId: (focusedCountryId) => {
    set({ focusedCountryId });
  },

  selectTech: async (branch, techId) => {
    await runClientStateAction(get, set, (client) => {
      if (!client.selectTech) {
        throw new Error("El cliente de simulación no soporta investigación tecnológica");
      }
      return client.selectTech({ branch, techId });
    });
  },

  startUniqueMegaproject: async (definitionId, regionId) => {
    await runClientStateAction(get, set, (client) => {
      if (!client.startUniqueMegaproject) {
        throw new Error("El cliente de simulación no soporta megaproyectos únicos");
      }
      return client.startUniqueMegaproject(
        regionId === undefined ? { definitionId } : { definitionId, regionId },
      );
    });
  },

  applyDiplomaticAction: async (action) => {
    await runClientStateAction(get, set, (client) => {
      if (!client.applyDiplomaticAction) {
        throw new Error("El cliente de simulación no soporta acciones diplomáticas");
      }
      return client.applyDiplomaticAction({ action });
    });
  },

  applyCyberAction: async (action) => {
    await runClientStateAction(get, set, (client) => {
      if (!client.applyCyberAction) {
        throw new Error("El cliente de simulación no soporta operaciones ciber");
      }
      return client.applyCyberAction({ action });
    });
  },

  setAutoPauseOnEvent: (autoPauseOnEvent) => {
    set({ autoPauseOnEvent });
  },

  setAutosaveError: (autosaveError) => {
    set({ autosaveError });
  },

  dismissAutosaveError: () => {
    set({ autosaveError: null });
  },

  setSpeed: (speed) => {
    set({ speed });
  },

  setActiveTab: (activeTab) => {
    set((state) => {
      if (activeTab !== "journal" || !state.isTutorialMode || !state.world || !state.playerCountryId) {
        return { activeTab };
      }
      const signals = { ...state.tutorialProgress.signals, "journal-visited": true };
      return {
        activeTab,
        tutorialProgress: evaluateTutorialProgress({
          world: state.world,
          playerCountryId: state.playerCountryId,
          progress: state.tutorialProgress,
          signals,
        }),
      };
    });
  },

  resolveInboxEvent: async (instanceId, optionId) => {
    if (!instanceId || !optionId) {
      return;
    }
    await get().advanceMonths(1, { eventChoices: { [instanceId]: optionId } });
  },

  markInboxRead: async (messageId) => {
    const state = get();
    if (!state.world || !messageId) {
      return;
    }
    const epoch = sessionEpoch;
    try {
      const payload = await requireClient().markInboxRead({ messageId });
      if (epoch === sessionEpoch) {
        set(stateData(payload));
      }
    } catch (error) {
      if (epoch !== sessionEpoch) {
        return;
      }
      releaseOwnedClientAfterFatal(error);
      set({ error: describeError(error) });
    }
  },

  continueAfterMilestone: async () => {
    const state = get();
    if (!state.world) {
      return;
    }
    const epoch = sessionEpoch;
    try {
      const payload = await requireClient().continueGame();
      if (epoch !== sessionEpoch) {
        return;
      }
      set({
        ...stateData(payload),
        mvpGoalAcknowledged: true,
      });
    } catch (error) {
      if (epoch !== sessionEpoch) {
        return;
      }
      releaseOwnedClientAfterFatal(error);
      set({ error: describeError(error) });
    }
  },

  startTutorialGame: async () => {
    await get().startNewGame(TUTORIAL_SCENARIO);
    if (get().screen !== "dashboard" || get().error) {
      return;
    }
    set({
      isTutorialMode: true,
      tutorialProgress: createInitialTutorialProgress(get().world?.tick ?? 0),
    });
  },

  recordTutorialSignal: (signal) => {
    set((state) => {
      if (!state.isTutorialMode || !state.world || !state.playerCountryId) {
        return {};
      }
      const signals = { ...state.tutorialProgress.signals, [signal]: true };
      return {
        tutorialProgress: evaluateTutorialProgress({
          world: state.world,
          playerCountryId: state.playerCountryId,
          progress: state.tutorialProgress,
          signals,
        }),
      };
    });
  },

  continueFreePlayFromTutorial: () => {
    set({ isTutorialMode: false, tutorialProgress: createInitialTutorialProgress() });
  },

  loadFromSave: async (payload, meta) => {
    const playerCountryId = meta?.playerCountryId ?? get().playerCountryId;
    if (!playerCountryId) {
      set({ error: "No se puede cargar una partida sin país de jugador" });
      return;
    }
    if (!isPlayableSavedCountry(payload, playerCountryId)) {
      set({
        error: `No se puede cargar la partida: el país ${playerCountryId} no existe en el guardado o no es jugable`,
      });
      return;
    }

    const epoch = ++sessionEpoch;
    pendingSteps = 0;
    set({ isSimulating: true, isPlaying: false, error: null });
    try {
      const result = await requireClient().loadSave(payload);
      if (epoch !== sessionEpoch) {
        return;
      }
      const goalReached = result.world.tick >= MVP_GOAL_WEEKS;
      set({
        screen: "dashboard",
        playerCountryId,
        mode: result.world.mode,
        seed: meta?.seed ?? get().seed,
        difficulty: result.world.difficulty ?? DEFAULT_DIFFICULTY,
        ...stateData(result),
        stagedPolicies: {},
        isSimulating: false,
        isPlaying: false,
        error: null,
        autosaveError: null,
        sessionId: get().sessionId + 1,
        mvpGoalReached: goalReached,
        mvpGoalAcknowledged: goalReached,
        simulationStepsApplied: 0,
        isTutorialMode: false,
        tutorialProgress: createInitialTutorialProgress(result.world.tick),
      });
    } catch (error) {
      if (epoch !== sessionEpoch) {
        return;
      }
      releaseOwnedClientAfterFatal(error);
      set({ isSimulating: false, error: describeError(error) });
    }
  },

  exportSaveSnapshot: async () => {
    const epoch = sessionEpoch;
    try {
      const snapshot = await requireClient().getSaveSnapshot();
      return epoch === sessionEpoch ? snapshot : null;
    } catch (error) {
      if (epoch !== sessionEpoch) {
        return null;
      }
      releaseOwnedClientAfterFatal(error);
      set({ error: describeError(error) });
      return null;
    }
  },

  applyDiscretePolicy: async (patch) => {
    const applied = await runClientStateAction(get, set, (client) => {
      if (!client.applyDiscretePolicy) {
        throw new Error("El cliente de simulación no soporta palancas discretas");
      }
      return client.applyDiscretePolicy({ patch });
    });
    if (applied && get().isTutorialMode) {
      get().recordTutorialSignal("policy-adjusted");
    }
  },

  startMegaproject: async (regionId, definitionId) => {
    await runClientStateAction(get, set, (client) => {
      if (!client.startMegaproject) {
        throw new Error("El cliente de simulación no soporta megaproyectos");
      }
      return client.startMegaproject({ regionId, definitionId });
    });
  },

  cancelMegaproject: async (regionId, instanceId) => {
    await runClientStateAction(get, set, (client) => {
      if (!client.cancelMegaproject) {
        throw new Error("El cliente de simulación no soporta cancelar megaproyectos");
      }
      return client.cancelMegaproject({ regionId, instanceId });
    });
  },

  startReform: async (lawId) => {
    await runClientStateAction(get, set, (client) => {
      if (!client.startReform) {
        throw new Error("El cliente de simulación no soporta reformas macro");
      }
      return client.startReform({ lawId });
    });
  },

  reformAction: async (action) => {
    await runClientStateAction(get, set, (client) => {
      if (!client.reformAction) {
        throw new Error("El cliente de simulación no soporta acciones de reforma");
      }
      return client.reformAction({ action });
    });
  },

  appointMinister: async (payload) => {
    await runClientStateAction(get, set, (client) => {
      if (!client.appointMinister) {
        throw new Error("El cliente de simulación no soporta nombramientos");
      }
      return client.appointMinister(payload);
    });
  },

  dismissMinister: async (portfolio) => {
    await runClientStateAction(get, set, (client) => {
      if (!client.dismissMinister) {
        throw new Error("El cliente de simulación no soporta destituciones");
      }
      return client.dismissMinister({ portfolio });
    });
  },

  setMinisterMandate: async (portfolio, mandate) => {
    await runClientStateAction(get, set, (client) => {
      if (!client.setMinisterMandate) {
        throw new Error("El cliente de simulación no soporta mandatos de gabinete");
      }
      return client.setMinisterMandate({ portfolio, mandate });
    });
  },

  setMinisterDelegation: async (portfolio, delegated) => {
    await runClientStateAction(get, set, (client) => {
      if (!client.setMinisterDelegation) {
        throw new Error("El cliente de simulación no soporta delegación de carteras");
      }
      return client.setMinisterDelegation({ portfolio, delegated });
    });
  },

  consolidateRegime: async () => {
    await runClientStateAction(get, set, (client) => {
      if (!client.consolidateRegime) {
        throw new Error("El cliente de simulación no soporta consolidar el régimen");
      }
      return client.consolidateRegime();
    });
  },

  rollbackAutocraticMeasures: async () => {
    await runClientStateAction(get, set, (client) => {
      if (!client.rollbackAutocraticMeasures) {
        throw new Error("El cliente de simulación no soporta retroceso institucional");
      }
      return client.rollbackAutocraticMeasures();
    });
  },

  resolveEvent: async (instanceId, optionId) => {
    const client = requireClient();
    if (!client.resolveEvent) {
      await get().resolveInboxEvent(instanceId, optionId);
      return;
    }
    const applied = await runClientStateAction(get, set, (c) =>
      c.resolveEvent!({ instanceId, optionId }),
    );
    if (applied && get().isTutorialMode) {
      set((state) => {
        if (!state.world || !state.playerCountryId) return {};
        return {
          tutorialProgress: evaluateTutorialProgress({
            world: state.world,
            playerCountryId: state.playerCountryId,
            progress: state.tutorialProgress,
          }),
        };
      });
    }
  },

  acknowledgeMvpGoal: () => {
    set({ mvpGoalAcknowledged: true });
  },

  resetGame: () => {
    sessionEpoch += 1;
    pendingSteps = 0;
    releaseOwnedClient();
    set({ ...INITIAL_DATA, sessionId: get().sessionId + 1 });
  },
}));

/** Selectores atómicos para evitar suscripciones amplias en la interfaz. */
export const selectors = {
  screen: (state: GameState) => state.screen,
  playerCountryId: (state: GameState) => state.playerCountryId,
  mode: (state: GameState) => state.mode,
  seed: (state: GameState) => state.seed,
  difficulty: (state: GameState) => state.difficulty,
  world: (state: GameState) => state.world,
  history: (state: GameState) => state.history,
  causalLog: (state: GameState) => state.causalLog,
  stagedPolicies: (state: GameState) => state.stagedPolicies,
  isSimulating: (state: GameState) => state.isSimulating,
  isPlaying: (state: GameState) => state.isPlaying,
  speed: (state: GameState) => state.speed,
  activeTab: (state: GameState) => state.activeTab,
  activeLens: (state: GameState) => state.activeLens,
  focusedCountryId: (state: GameState) => state.focusedCountryId,
  autoPauseOnEvent: (state: GameState) => state.autoPauseOnEvent,
  error: (state: GameState) => state.error,
  autosaveError: (state: GameState) => state.autosaveError,
  sessionId: (state: GameState) => state.sessionId,
  mvpGoalReached: (state: GameState) => state.mvpGoalReached,
  mvpGoalAcknowledged: (state: GameState) => state.mvpGoalAcknowledged,
  simulationStepsApplied: (state: GameState) => state.simulationStepsApplied,
  isTutorialMode: (state: GameState) => state.isTutorialMode,
  tutorialProgress: (state: GameState) => state.tutorialProgress,
} as const;
