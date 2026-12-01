/**
 * Generador de la matriz comercial bilateral inicial (13x13).
 *
 * Gravedad + Iterative Proportional Fitting (IPF/Sinkhorn):
 * `W_ij ∝ X_i · M_j · afinidad(region_i, region_j)` y luego se ajustan filas y
 * columnas hasta que cada país exporta e importa sus totales. La diagonal queda
 * estrictamente en cero: un país no comercia consigo mismo.
 *
 * Los totales crudos de los perfiles no son factibles con diagonal cero cuando
 * una entidad no jugable concentra más comercio que el resto del mundo. Por eso
 * las entidades no jugables actúan como residual: absorben el comercio que no
 * ocurre entre países jugables, manteniendo intactos los totales de estos.
 */

import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import type { CountryRuntimeState } from "../schema/simulationState";
import {
  createZeroBilateralMatrix,
  type BilateralTradeMatrix,
} from "../schema/worldState";

interface TradeMargins {
  readonly exports: number[];
  readonly imports: number[];
}

function assertNonNegativeFinite(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(
      `${label} debe ser un número finito no negativo (recibido: ${value}).`,
    );
  }
  return value;
}

function sumValues(values: readonly number[], indices?: readonly number[]): number {
  let total = 0;
  if (indices) {
    for (const index of indices) total += values[index] ?? 0;
  } else {
    for (const value of values) total += value;
  }
  return total;
}

function regionAffinity(
  regionA: string,
  regionB: string,
  config: EngineConfig,
): number {
  const tradeConfig = config.worldTradeInit;
  const knownRegions: readonly string[] = tradeConfig.knownRegions;

  if (
    regionA === tradeConfig.neutralRegion ||
    regionB === tradeConfig.neutralRegion ||
    !knownRegions.includes(regionA) ||
    !knownRegions.includes(regionB)
  ) {
    return tradeConfig.neutralAffinity;
  }

  if (regionA === regionB) return tradeConfig.sameRegionAffinity;

  for (const pair of tradeConfig.regionalAffinities) {
    const matches =
      (pair.regionA === regionA && pair.regionB === regionB) ||
      (pair.regionA === regionB && pair.regionB === regionA);
    if (matches) return pair.affinity;
  }

  return tradeConfig.neutralAffinity;
}

/** Reparte `total` entre `indices` de forma proporcional a `weights`. */
function distributeTotal(
  total: number,
  weights: readonly number[],
  indices: readonly number[],
  size: number,
): number[] {
  const result = new Array<number>(size).fill(0);
  if (total <= 0 || indices.length === 0) return result;

  let weightSum = 0;
  for (const index of indices) weightSum += Math.max(0, weights[index] ?? 0);

  if (weightSum > 0) {
    for (const index of indices) {
      result[index] = (total * Math.max(0, weights[index] ?? 0)) / weightSum;
    }
  } else {
    const even = total / indices.length;
    for (const index of indices) result[index] = even;
  }

  return result;
}

/**
 * Garantiza `x_i + m_i <= total` para todo país: con diagonal cero, un país no
 * puede exportar e importar más que el comercio total del mundo. Solo se usa
 * cuando no hay entidad no jugable que absorba el exceso.
 */
function enforceFeasibleMargins(
  exports: number[],
  imports: number[],
  total: number,
): void {
  if (total <= 0) return;
  const n = exports.length;

  for (let iteration = 0; iteration < 64; iteration += 1) {
    let worstPair = 0;
    for (let i = 0; i < n; i += 1) {
      worstPair = Math.max(worstPair, (exports[i] ?? 0) + (imports[i] ?? 0));
    }
    if (worstPair <= total * (1 + 1e-12)) return;

    let removedExports = 0;
    let removedImports = 0;
    for (let i = 0; i < n; i += 1) {
      const pair = (exports[i] ?? 0) + (imports[i] ?? 0);
      if (pair <= total) continue;
      const factor = total / pair;
      removedExports += (exports[i] ?? 0) * (1 - factor);
      removedImports += (imports[i] ?? 0) * (1 - factor);
      exports[i] = (exports[i] ?? 0) * factor;
      imports[i] = (imports[i] ?? 0) * factor;
    }
    if (removedExports <= 0 && removedImports <= 0) return;

    const slack = new Array<number>(n).fill(0);
    let slackTotal = 0;
    for (let i = 0; i < n; i += 1) {
      const value = Math.max(0, total - (exports[i] ?? 0) - (imports[i] ?? 0));
      slack[i] = value;
      slackTotal += value;
    }
    if (slackTotal <= 0) return;

    for (let i = 0; i < n; i += 1) {
      exports[i] = (exports[i] ?? 0) + (removedExports * (slack[i] ?? 0)) / slackTotal;
    }

    slackTotal = 0;
    for (let i = 0; i < n; i += 1) {
      const value = Math.max(0, total - (exports[i] ?? 0) - (imports[i] ?? 0));
      slack[i] = value;
      slackTotal += value;
    }
    if (slackTotal <= 0) return;

    for (let i = 0; i < n; i += 1) {
      imports[i] = (imports[i] ?? 0) + (removedImports * (slack[i] ?? 0)) / slackTotal;
    }
  }
}

function computeMargins(
  countries: readonly CountryRuntimeState[],
  config: EngineConfig,
): TradeMargins {
  const rawExports = countries.map((country) =>
    assertNonNegativeFinite(
      country.trade.exportsBillionsUsd,
      `Las exportaciones de "${country.id}"`,
    ),
  );
  const rawImports = countries.map((country) =>
    assertNonNegativeFinite(
      country.trade.importsBillionsUsd,
      `Las importaciones de "${country.id}"`,
    ),
  );

  const playable: number[] = [];
  const nonPlayable: number[] = [];
  countries.forEach((country, index) => {
    (country.playable ? playable : nonPlayable).push(index);
  });

  if (playable.length > 0 && nonPlayable.length > 0) {
    const playableExports = sumValues(rawExports, playable);
    const playableImports = sumValues(rawImports, playable);

    let maxPlayablePair = 0;
    for (const index of playable) {
      maxPlayablePair = Math.max(
        maxPlayablePair,
        (rawExports[index] ?? 0) + (rawImports[index] ?? 0),
      );
    }

    const tradeConfig = config.worldTradeInit;
    const share = Math.min(1, Math.max(0, tradeConfig.intraPlayableTradeShare));
    const feasibilitySlack = Math.max(
      0,
      playableExports + playableImports - maxPlayablePair,
    );
    const intraPlayable = Math.min(
      share * Math.min(playableExports, playableImports),
      feasibilitySlack,
    );

    const residualExports = Math.max(0, playableImports - intraPlayable);
    const residualImports = Math.max(0, playableExports - intraPlayable);

    const exportMargins = rawExports.slice();
    const importMargins = rawImports.slice();
    const distributedExports = distributeTotal(
      residualExports,
      rawExports,
      nonPlayable,
      countries.length,
    );
    const distributedImports = distributeTotal(
      residualImports,
      rawImports,
      nonPlayable,
      countries.length,
    );

    for (const index of nonPlayable) {
      exportMargins[index] = distributedExports[index] ?? 0;
      importMargins[index] = distributedImports[index] ?? 0;
    }

    return { exports: exportMargins, imports: importMargins };
  }

  // Sin entidad no jugable (o sin jugables): balanceo proporcional del lado
  // excedente y, si hace falta, reparación de factibilidad con diagonal cero.
  const exportMargins = rawExports.slice();
  const importMargins = rawImports.slice();
  const totalExports = sumValues(exportMargins);
  const totalImports = sumValues(importMargins);

  if (totalExports > totalImports) {
    const scale = totalImports / totalExports;
    for (let i = 0; i < exportMargins.length; i += 1) {
      exportMargins[i] = (exportMargins[i] ?? 0) * scale;
    }
  } else if (totalImports > totalExports) {
    const scale = totalExports / totalImports;
    for (let i = 0; i < importMargins.length; i += 1) {
      importMargins[i] = (importMargins[i] ?? 0) * scale;
    }
  }

  enforceFeasibleMargins(
    exportMargins,
    importMargins,
    Math.min(totalExports, totalImports),
  );

  return { exports: exportMargins, imports: importMargins };
}

function fitWithIpf(
  weights: readonly number[][],
  exportTargets: readonly number[],
  importTargets: readonly number[],
  maxIterations: number,
  tolerance: number,
): number[][] {
  const n = weights.length;
  const flows = weights.map((row) => row.slice());
  const activeExporter = exportTargets.map((target) => target > 0);
  const activeImporter = importTargets.map((target) => target > 0);

  for (let i = 0; i < n; i += 1) {
    if (activeExporter[i]) continue;
    const row = flows[i];
    if (!row) continue;
    row.fill(0);
  }
  for (let j = 0; j < n; j += 1) {
    if (activeImporter[j]) continue;
    for (let i = 0; i < n; i += 1) {
      const row = flows[i];
      if (row) row[j] = 0;
    }
  }

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    for (let i = 0; i < n; i += 1) {
      const row = flows[i];
      if (!row) continue;
      if (!activeExporter[i]) {
        row.fill(0);
        continue;
      }

      let rowSum = 0;
      for (let j = 0; j < n; j += 1) rowSum += row[j] ?? 0;

      if (rowSum > 0) {
        const scale = (exportTargets[i] ?? 0) / rowSum;
        for (let j = 0; j < n; j += 1) row[j] = (row[j] ?? 0) * scale;
      } else {
        const candidates: number[] = [];
        for (let j = 0; j < n; j += 1) {
          if (j !== i && activeImporter[j]) candidates.push(j);
        }
        if (candidates.length > 0) {
          const even = (exportTargets[i] ?? 0) / candidates.length;
          for (const j of candidates) row[j] = even;
        }
      }
    }

    for (let j = 0; j < n; j += 1) {
      if (!activeImporter[j]) {
        for (let i = 0; i < n; i += 1) {
          const row = flows[i];
          if (row) row[j] = 0;
        }
        continue;
      }

      let columnSum = 0;
      for (let i = 0; i < n; i += 1) columnSum += flows[i]?.[j] ?? 0;

      if (columnSum > 0) {
        const scale = (importTargets[j] ?? 0) / columnSum;
        for (let i = 0; i < n; i += 1) {
          const row = flows[i];
          if (row) row[j] = (row[j] ?? 0) * scale;
        }
      } else {
        const candidates: number[] = [];
        for (let i = 0; i < n; i += 1) {
          if (i !== j && activeExporter[i]) candidates.push(i);
        }
        if (candidates.length > 0) {
          const even = (importTargets[j] ?? 0) / candidates.length;
          for (const i of candidates) {
            const row = flows[i];
            if (row) row[j] = even;
          }
        }
      }
    }

    let maxError = 0;
    for (let i = 0; i < n; i += 1) {
      let rowSum = 0;
      for (let j = 0; j < n; j += 1) rowSum += flows[i]?.[j] ?? 0;
      maxError = Math.max(
        maxError,
        Math.abs(rowSum - (exportTargets[i] ?? 0)),
      );
    }
    for (let j = 0; j < n; j += 1) {
      let columnSum = 0;
      for (let i = 0; i < n; i += 1) columnSum += flows[i]?.[j] ?? 0;
      maxError = Math.max(
        maxError,
        Math.abs(columnSum - (importTargets[j] ?? 0)),
      );
    }
    if (maxError <= tolerance) break;
  }

  return flows;
}

function maxMarginError(
  flows: readonly number[][],
  exportTargets: readonly number[],
  importTargets: readonly number[],
  indices: readonly number[],
): number {
  let maxError = 0;
  for (const i of indices) {
    let rowSum = 0;
    for (let j = 0; j < flows.length; j += 1) rowSum += flows[i]?.[j] ?? 0;
    maxError = Math.max(
      maxError,
      Math.abs(rowSum - (exportTargets[i] ?? 0)),
    );
  }
  for (const j of indices) {
    let columnSum = 0;
    for (let i = 0; i < flows.length; i += 1) {
      columnSum += flows[i]?.[j] ?? 0;
    }
    maxError = Math.max(
      maxError,
      Math.abs(columnSum - (importTargets[j] ?? 0)),
    );
  }
  return maxError;
}

export function buildInitialBilateralTradeMatrix(
  countries: readonly CountryRuntimeState[],
  config: EngineConfig = ENGINE_CONFIG,
): BilateralTradeMatrix {
  if (countries.length < 2) {
    throw new RangeError(
      "El generador de comercio bilateral requiere al menos 2 países.",
    );
  }

  const countryIds = countries.map((country) => country.id);
  const matrix = createZeroBilateralMatrix(countryIds);
  const margins = computeMargins(countries, config);

  const weights: number[][] = countries.map((exporter, i) => {
    const row = new Array<number>(countries.length).fill(0);
    for (let j = 0; j < countries.length; j += 1) {
      if (i === j) continue;
      const importer = countries[j];
      if (!importer) continue;
      row[j] =
        (margins.exports[i] ?? 0) *
        (margins.imports[j] ?? 0) *
        regionAffinity(exporter.region, importer.region, config);
    }
    return row;
  });

  const tradeConfig = config.worldTradeInit;

  // Si un país agota el comercio total (exportaciones + importaciones), ningún
  // par de los demás países puede intercambiar entre sí. Fijar esos flujos a 0
  // evita que IPF persiga un límite que solo alcanzaría en infinitas iteraciones.
  const totalTrade = margins.exports.reduce((sum, value) => sum + value, 0);
  if (totalTrade > 0) {
    const structuralSlack = Math.max(
      tradeConfig.tolerance,
      totalTrade * 1e-12,
    );
    const tight = countries.map(
      (_, i) =>
        (margins.exports[i] ?? 0) + (margins.imports[i] ?? 0) >=
        totalTrade - structuralSlack,
    );
    if (tight.some(Boolean)) {
      for (let i = 0; i < countries.length; i += 1) {
        for (let j = 0; j < countries.length; j += 1) {
          if (i === j || tight[i] || tight[j]) continue;
          const row = weights[i];
          if (row) row[j] = 0;
        }
      }
    }
  }

  const flows = fitWithIpf(
    weights,
    margins.exports,
    margins.imports,
    tradeConfig.maxIterations,
    tradeConfig.tolerance,
  );

  const playableIndices: number[] = [];
  for (let i = 0; i < countries.length; i += 1) {
    if (countries[i]?.playable) playableIndices.push(i);
  }
  const marginError = maxMarginError(
    flows,
    margins.exports,
    margins.imports,
    playableIndices,
  );
  if (marginError > tradeConfig.tolerance) {
    throw new RangeError(
      `El ajuste de comercio bilateral no converge para los países jugables: ` +
        `error máximo de margen ${marginError} frente a la tolerancia ${tradeConfig.tolerance}.`,
    );
  }

  for (let i = 0; i < countries.length; i += 1) {
    const exporter = countries[i];
    if (!exporter) continue;
    if (
      exporter.id === "__proto__" ||
      exporter.id === "constructor" ||
      exporter.id === "prototype" ||
      !Object.prototype.hasOwnProperty.call(matrix, exporter.id)
    ) {
      throw new RangeError(`ID de país inválido para la matriz comercial: "${exporter.id}".`);
    }
    const exporterRow = matrix[exporter.id];
    if (!exporterRow) {
      throw new Error(`No se pudo crear la fila comercial de "${exporter.id}".`);
    }

    for (let j = 0; j < countries.length; j += 1) {
      const importer = countries[j];
      if (!importer) continue;
      if (
        importer.id === "__proto__" ||
        importer.id === "constructor" ||
        importer.id === "prototype"
      ) {
        throw new RangeError(`ID de país inválido para la matriz comercial: "${importer.id}".`);
      }
      const value = Math.max(0, flows[i]?.[j] ?? 0);
      if (!Number.isFinite(value)) {
        throw new RangeError(
          `Flujo comercial no finito entre "${exporter.id}" y "${importer.id}".`,
        );
      }
      Object.defineProperty(exporterRow, importer.id, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }

  return matrix;
}
