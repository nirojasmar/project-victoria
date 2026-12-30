/**
 * Datos geográficos simplificados y proyección equirectangular pura para el
 * mapa 2D. Sin lógica de simulación ni cálculos económicos.
 */

export const MAP_VIEWBOX_WIDTH = 1000;
export const MAP_VIEWBOX_HEIGHT = 500;

export type LonLat = readonly [lon: number, lat: number];

export interface GeoCountryShape {
  iso3: string;
  name: string;
  /** Centroide aproximado `[lon, lat]` para etiquetas y foco. */
  centroid: LonLat;
  polygons: readonly (readonly LonLat[])[];
}

/**
 * Proyección equirectangular: `lon ∈ [-180, 180]`, `lat ∈ [-90, 90]`.
 * `x = (lon + 180) / 360 * width`, `y = (90 - lat) / 180 * height`.
 */
export function projectLonLat(
  lon: number,
  lat: number,
  width: number = MAP_VIEWBOX_WIDTH,
  height: number = MAP_VIEWBOX_HEIGHT,
): { x: number; y: number } {
  return {
    x: ((lon + 180) / 360) * width,
    y: ((90 - lat) / 180) * height,
  };
}

function polygonToPath(
  polygon: readonly LonLat[],
  width: number,
  height: number,
): string {
  const [first] = polygon;
  if (first === undefined) return "";
  const parts: string[] = [];
  for (const [lon, lat] of polygon) {
    const { x, y } = projectLonLat(lon, lat, width, height);
    parts.push(`${x.toFixed(2)},${y.toFixed(2)}`);
  }
  return `M${parts.join("L")}Z`;
}

/** Convierte todos los polígonos de un país en un único `d` SVG (subpaths). */
export function countryToSvgPath(
  shape: GeoCountryShape,
  width: number = MAP_VIEWBOX_WIDTH,
  height: number = MAP_VIEWBOX_HEIGHT,
): string {
  return shape.polygons
    .map((polygon) => polygonToPath(polygon, width, height))
    .filter((path) => path.length > 0)
    .join(" ");
}

/** Masa terrestre de fondo (Resto del Mundo) en polígonos simplificados. */
export const RDM_GEO: GeoCountryShape = {
  iso3: "RDM",
  name: "Resto del Mundo",
  centroid: [10, 20],
  polygons: [
    // Norteamérica (Canadá, Alaska, Centroamérica)
    [
      [-168, 72], [-140, 70], [-120, 72], [-95, 74], [-75, 70], [-60, 60],
      [-55, 50], [-65, 45], [-70, 42], [-75, 35], [-82, 25], [-90, 18],
      [-98, 16], [-105, 20], [-115, 30], [-125, 40], [-130, 50], [-140, 60],
      [-160, 66],
    ],
    // Sudamérica (cuerpo principal)
    [
      [-80, 10], [-70, 12], [-60, 10], [-50, 0], [-35, -5], [-38, -15],
      [-48, -25], [-58, -35], [-65, -45], [-72, -52], [-75, -45], [-72, -30],
      [-78, -15], [-80, 0],
    ],
    // África
    [
      [-17, 15], [-10, 35], [10, 37], [32, 32], [43, 12], [51, 12],
      [42, -5], [40, -20], [30, -33], [15, -35], [10, -20], [5, 5],
      [-10, 5], [-15, 10],
    ],
    // Europa (no jugable)
    [
      [-5, 36], [-10, 43], [-5, 50], [5, 58], [5, 68], [20, 72], [45, 70],
      [60, 65], [55, 55], [40, 50], [30, 45], [15, 42], [5, 43],
    ],
    // Asia
    [
      [60, 65], [90, 75], [120, 75], [150, 70], [170, 65], [160, 55],
      [140, 45], [125, 40], [122, 30], [110, 20], [100, 10], [92, 20],
      [78, 8], [68, 22], [60, 25], [55, 38], [50, 45], [60, 52],
    ],
    // Oriente Medio
    [
      [35, 30], [45, 38], [60, 30], [58, 22], [50, 15], [42, 12], [35, 20],
    ],
    // Australia
    [
      [114, -22], [122, -14], [135, -12], [145, -15], [153, -27], [148, -38],
      [138, -35], [125, -33], [115, -35],
    ],
    // Indonesia / archipiélago
    [
      [96, 5], [106, -6], [115, -8], [130, -8], [141, -6], [140, -2],
      [132, 0], [120, 2], [112, 3], [104, 1],
    ],
    // Antártida
    [
      [-180, -70], [-120, -75], [-60, -70], [0, -72], [60, -70], [120, -72],
      [180, -70], [180, -85], [-180, -85],
    ],
  ],
};

/** Los 12 países jugables con polígonos reconocibles y centroide `[lon, lat]`. */
export const PLAYABLE_GEO_COUNTRIES: readonly GeoCountryShape[] = [
  {
    iso3: "ARG",
    name: "Argentina",
    centroid: [-64, -35],
    polygons: [
      [
        [-68, -22], [-64, -22], [-58, -27], [-55, -28], [-58, -34],
        [-57, -38], [-62, -40], [-65, -45], [-68, -52], [-71, -54],
        [-73, -50], [-72, -40], [-69, -32], [-68, -24],
      ],
    ],
  },
  {
    iso3: "BRA",
    name: "Brasil",
    centroid: [-53, -12],
    polygons: [
      [
        [-73.5, 5.2], [-67, 2], [-60, 5], [-51, 4], [-50, 0], [-44, -2.5],
        [-38, -5], [-35, -8], [-39, -16], [-48, -25], [-53, -33],
        [-57, -30], [-54, -24], [-58, -20], [-58, -15], [-65, -10],
        [-70, -10], [-73.5, -7], [-70, -2], [-69, 2],
      ],
    ],
  },
  {
    iso3: "CHN",
    name: "China",
    centroid: [104, 35],
    polygons: [
      [
        [74, 39.5], [80, 45], [87, 49], [96, 53], [105, 50], [119, 53],
        [125, 53], [130, 48], [134, 48], [131, 43], [124, 40], [121, 39],
        [119, 35], [122, 30], [120, 25], [115, 22], [110, 21], [108, 21],
        [102, 22], [98, 24], [92, 28], [85, 28], [78, 35], [76, 38],
      ],
    ],
  },
  {
    iso3: "COL",
    name: "Colombia",
    centroid: [-73, 4],
    polygons: [
      [
        [-79, 9], [-75, 11], [-72, 11.5], [-71, 12], [-68, 11], [-67, 9],
        [-67, 6], [-70, 2.5], [-70, -2], [-73, -4], [-75, -1], [-78, 1],
        [-79, 3], [-77, 5], [-77.5, 8],
      ],
    ],
  },
  {
    iso3: "DEU",
    name: "Alemania",
    centroid: [10.5, 51.2],
    polygons: [
      [
        [6, 51], [7, 53.5], [9, 54.5], [11, 54.5], [13, 54.5], [14, 53.5],
        [14.8, 51.5], [13.5, 49], [12.5, 48], [10.5, 47.5], [8, 47.6],
        [7.5, 49], [6, 50],
      ],
    ],
  },
  {
    iso3: "ESP",
    name: "España",
    centroid: [-3.5, 40.2],
    polygons: [
      [
        [-9.2, 43.5], [-7, 43.8], [-2, 43.4], [2, 42.5], [3.3, 41.9],
        [0, 39], [-1, 37], [-5.5, 36], [-7.2, 37], [-7, 39.5], [-7.5, 41.5],
        [-8.5, 42.5],
      ],
    ],
  },
  {
    iso3: "GBR",
    name: "Reino Unido",
    centroid: [-2.5, 54],
    polygons: [
      // Gran Bretaña
      [
        [-5.5, 50], [-3, 50.5], [1.5, 51], [-0.5, 53], [-2, 55], [-3, 58.5],
        [-5, 58], [-5.5, 56], [-3.5, 54], [-5, 53], [-4.5, 51.5],
      ],
      // Irlanda del Norte
      [[-8, 55], [-6, 55], [-5.5, 54], [-7.5, 54]],
    ],
  },
  {
    iso3: "JPN",
    name: "Japón",
    centroid: [138.5, 37],
    polygons: [
      // Honshu
      [
        [140.5, 41.5], [141.5, 40], [141, 37], [140.5, 35.5], [139.8, 35],
        [136.5, 36.8], [136, 38], [137.5, 37], [139.5, 39.5],
      ],
      // Hokkaido
      [
        [145, 43.2], [145.5, 43.5], [143, 42], [140.5, 42.5], [140, 43.5],
        [141.5, 45.4], [144, 44.5],
      ],
      // Kyushu
      [[131, 33.5], [131.5, 32], [130.2, 31], [129.5, 33], [130.5, 34]],
      // Shikoku
      [[134.5, 34.3], [134.2, 33.4], [133, 33.5], [132.5, 34.1]],
    ],
  },
  {
    iso3: "MEX",
    name: "México",
    centroid: [-102, 23.5],
    polygons: [
      [
        [-117, 32.5], [-114, 32.5], [-108, 31.3], [-103, 29], [-97, 26],
        [-92, 18.5], [-87, 21], [-86.7, 21.2], [-90, 19], [-94, 18],
        [-90, 16], [-88, 17.5], [-92, 15], [-96, 16], [-104, 19], [-106, 23],
        [-110, 24], [-112, 29], [-115, 32],
      ],
    ],
  },
  {
    iso3: "RUS",
    name: "Rusia",
    centroid: [95, 62],
    polygons: [
      [
        [28, 60], [30, 66], [40, 68], [55, 70], [70, 72], [90, 75],
        [110, 73], [130, 72], [160, 70], [170, 66], [160, 60], [155, 55],
        [142, 50], [135, 45], [130, 42], [120, 52], [105, 52], [95, 50],
        [80, 50], [60, 50], [50, 48], [40, 45], [37, 47], [32, 52], [28, 56],
      ],
    ],
  },
  {
    iso3: "SAU",
    name: "Arabia Saudí",
    centroid: [45, 24],
    polygons: [
      [
        [35, 28.5], [38, 31.5], [42, 31], [46, 30], [48, 30], [50, 27],
        [51, 26], [56, 24], [55, 20], [52, 17], [48, 18], [44, 17],
        [42, 17], [39, 20], [36, 25],
      ],
    ],
  },
  {
    iso3: "USA",
    name: "Estados Unidos",
    centroid: [-98, 39],
    polygons: [
      // Estados contiguos
      [
        [-124.7, 48.4], [-123, 46], [-124.2, 42], [-122, 37], [-117.1, 32.5],
        [-111, 31.3], [-108, 31.3], [-106.5, 31.8], [-103, 29], [-97, 26],
        [-93.8, 29.8], [-89, 29], [-84, 30], [-81, 25.2], [-80, 26.8],
        [-81.5, 31], [-75.5, 35.5], [-75.5, 38], [-73.5, 40.5], [-70, 41.5],
        [-67, 45], [-69, 47], [-82, 43], [-83, 46], [-89, 48], [-95, 49],
        [-104, 49], [-115, 49], [-123, 49],
      ],
      // Alaska
      [
        [-165, 68], [-155, 71], [-141, 70], [-141, 60], [-150, 59],
        [-158, 56], [-162, 60], [-168, 65],
      ],
    ],
  },
];
