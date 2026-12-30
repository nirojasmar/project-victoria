import {
  createDefaultMegaprojectCatalog,
  createDefaultUniqueMegaprojectCatalog,
  type MegaprojectId,
  type MegaprojectPhase,
  type RegionRuntimeState,
  type RegionTier,
  type RegionTrait,
} from "@victoria/engine";

export interface CityIllustrationProps {
  region: RegionRuntimeState;
}

export const TIER_ERA_NAMES: Record<RegionTier, string> = {
  1: "Industrial 2000",
  2: "Metrópoli Moderna",
  3: "Ciudad Inteligente",
  4: "Ecopolis",
  5: "Arcología",
};

export const TRAIT_LABELS: Record<RegionTrait, string> = {
  deep_water_port: "Puerto de aguas profundas",
  energy_basin: "Cuenca energética",
  university_hub: "Polo universitario",
  border_corridor: "Corredor fronterizo",
  conflict_zone: "Zona de conflicto",
  industrial_heartland: "Corazón industrial",
  agricultural_belt: "Cinturón agrícola",
  financial_center: "Centro financiero",
};

export const TRAIT_DESCRIPTIONS: Record<RegionTrait, string> = {
  deep_water_port:
    "Facilita el comercio exterior y el desarrollo privado; sinergia +25 % con megapuertos y ZEE.",
  energy_basin:
    "Estabiliza la matriz energética y atrae inversión; sinergia +25 % con centrales energéticas.",
  university_hub:
    "Impulsa innovación y empleo formal; sinergia +25 % con polos tecnológicos y Estado digital.",
  border_corridor:
    "Punto de intercambio fronterizo; dinamiza ZEE, aunque encarece el control territorial.",
  conflict_zone:
    "Frena el desarrollo privado y la seguridad; sinergia +25 % con corredores logísticos y control territorial.",
  industrial_heartland:
    "Base manufacturera con bonos a la seguridad y la infraestructura local; acelera el desarrollo privado.",
  agricultural_belt:
    "Base agroexportadora; sinergia +25 % con corredores ferroviarios y logísticos.",
  financial_center:
    "Atrae capital y servicios avanzados; sinergia +25 % con complejos hospitalarios y Estado digital.",
};

export const MEGAPROJECT_PHASE_LABELS: Record<MegaprojectPhase, string> = {
  phase_1_licensing: "Fase 1: Licencias 0–25 %",
  phase_2_construction: "Fase 2: Obra civil 25–85 %",
  phase_3_commissioning: "Fase 3: Puesta en marcha 85–100 %",
  completed: "Completado",
};

const EMBLEM_GLYPHS: Record<MegaprojectId, string> = {
  rail_corridor: "RC",
  megaport_hub: "MP",
  strategic_power_plant: "CE",
  tech_university_hub: "PT",
  special_economic_zone: "ZE",
  hospital_urban_complex: "HU",
  territorial_control_center: "CT",
  digital_state_platform: "ED",
};

function TierScene({ tier }: { tier: RegionTier }) {
  const commonGround = (
    <rect x="0" y="190" width="400" height="30" fill="#0f172a" />
  );

  switch (tier) {
    case 1:
      return (
        <g data-testid="city-tier-scene-1" data-scene-feature="industrial-factories">
          <rect x="0" y="0" width="400" height="220" fill="#1e293b" />
          <rect x="0" y="150" width="400" height="40" fill="#334155" />
          {/* Chimeneas y humo */}
          <rect x="70" y="70" width="16" height="85" fill="#64748b" />
          <rect x="66" y="66" width="24" height="8" fill="#94a3b8" />
          <circle cx="78" cy="52" r="10" fill="#94a3b8" opacity="0.45" />
          <circle cx="92" cy="38" r="13" fill="#94a3b8" opacity="0.3" />
          <rect x="118" y="88" width="14" height="67" fill="#64748b" />
          <circle cx="125" cy="74" r="9" fill="#94a3b8" opacity="0.35" />
          {/* Fábrica con techo sierra */}
          <polygon
            points="40,165 40,120 85,100 85,120 130,100 130,120 175,100 175,165"
            fill="#475569"
            stroke="#94a3b8"
            strokeWidth="2"
          />
          <rect x="55" y="130" width="18" height="16" fill="#fbbf24" opacity="0.8" />
          <rect x="95" y="130" width="18" height="16" fill="#fbbf24" opacity="0.8" />
          <rect x="137" y="130" width="18" height="16" fill="#fbbf24" opacity="0.8" />
          {/* Bloques urbanos clásicos */}
          <rect x="215" y="92" width="48" height="98" fill="#475569" stroke="#64748b" strokeWidth="2" />
          <rect x="272" y="112" width="42" height="78" fill="#3f4c60" stroke="#64748b" strokeWidth="2" />
          <rect x="325" y="78" width="44" height="112" fill="#334155" stroke="#64748b" strokeWidth="2" />
          {[0, 1, 2].map((row) =>
            [0, 1].map((col) => (
              <rect
                key={`b1-${row}-${col}`}
                x={223 + col * 20}
                y={104 + row * 22}
                width="12"
                height="12"
                fill="#f59e0b"
                opacity="0.7"
              />
            )),
          )}
          <rect x="281" y="124" width="24" height="10" fill="#cbd5e1" opacity="0.4" />
          <rect x="281" y="148" width="24" height="10" fill="#cbd5e1" opacity="0.4" />
          <rect x="334" y="92" width="26" height="12" fill="#f59e0b" opacity="0.65" />
          <rect x="334" y="120" width="26" height="12" fill="#f59e0b" opacity="0.65" />
          <rect x="334" y="148" width="26" height="12" fill="#f59e0b" opacity="0.65" />
          {commonGround}
        </g>
      );
    case 2:
      return (
        <g data-testid="city-tier-scene-2" data-scene-feature="modern-skyline-bridge">
          <rect x="0" y="0" width="400" height="220" fill="#0f2537" />
          <rect x="0" y="170" width="400" height="20" fill="#1d4ed8" opacity="0.35" />
          {/* Rascacielos de cristal */}
          <polygon points="48,190 48,96 74,72 100,96 100,190" fill="#0e7490" stroke="#67e8f9" strokeWidth="2" />
          <rect x="58" y="106" width="10" height="74" fill="#a5f3fc" opacity="0.35" />
          <rect x="80" y="106" width="10" height="74" fill="#a5f3fc" opacity="0.35" />
          <rect x="120" y="58" width="40" height="132" fill="#155e75" stroke="#22d3ee" strokeWidth="2" />
          {[0, 1, 2, 3, 4].map((row) => (
            <rect key={`t2-${row}`} x="126" y={68 + row * 22} width="28" height="10" fill="#67e8f9" opacity="0.55" />
          ))}
          <rect x="175" y="90" width="36" height="100" fill="#0e7490" stroke="#67e8f9" strokeWidth="2" />
          <rect x="181" y="102" width="24" height="8" fill="#a5f3fc" opacity="0.45" />
          <rect x="181" y="122" width="24" height="8" fill="#a5f3fc" opacity="0.45" />
          <rect x="181" y="142" width="24" height="8" fill="#a5f3fc" opacity="0.45" />
          <rect x="228" y="74" width="34" height="116" fill="#155e75" stroke="#22d3ee" strokeWidth="2" />
          <rect x="234" y="86" width="22" height="96" fill="#67e8f9" opacity="0.25" />
          {/* Puente vial y horizonte metropolitano */}
          <rect x="270" y="134" width="130" height="10" fill="#94a3b8" />
          <rect x="292" y="112" width="6" height="78" fill="#cbd5e1" />
          <rect x="366" y="112" width="6" height="78" fill="#cbd5e1" />
          <path d="M295 118 Q332 156 369 118" fill="none" stroke="#38bdf8" strokeWidth="2" />
          <rect x="280" y="158" width="36" height="32" fill="#1e3a5f" stroke="#38bdf8" strokeWidth="1.5" />
          <rect x="324" y="146" width="32" height="44" fill="#17324d" stroke="#38bdf8" strokeWidth="1.5" />
          <rect x="364" y="162" width="32" height="28" fill="#1e3a5f" stroke="#38bdf8" strokeWidth="1.5" />
          {commonGround}
        </g>
      );
    case 3:
      return (
        <g data-testid="city-tier-scene-3" data-scene-feature="smart-towers-data-antennas-light-rail">
          <rect x="0" y="0" width="400" height="220" fill="#071c2c" />
          {/* Torres conectadas */}
          <rect x="46" y="78" width="42" height="112" fill="#0b3b53" stroke="#22d3ee" strokeWidth="2" />
          <rect x="120" y="48" width="48" height="142" fill="#0c4a6e" stroke="#38bdf8" strokeWidth="2" />
          <rect x="204" y="90" width="40" height="100" fill="#0b3b53" stroke="#22d3ee" strokeWidth="2" />
          <rect x="280" y="62" width="46" height="128" fill="#0c4a6e" stroke="#38bdf8" strokeWidth="2" />
          {[0, 1, 2, 3, 4].map((row) => (
            <g key={`t3-${row}`}>
              <rect x="128" y={62 + row * 22} width="32" height="9" fill="#67e8f9" opacity="0.7" />
              <rect x="288" y={74 + row * 22} width="30" height="9" fill="#67e8f9" opacity="0.7" />
            </g>
          ))}
          {/* Antenas de fibra / datos */}
          <line x1="67" y1="78" x2="67" y2="52" stroke="#34d399" strokeWidth="2" />
          <circle cx="67" cy="50" r="4" fill="#34d399" />
          <line x1="144" y1="48" x2="144" y2="22" stroke="#34d399" strokeWidth="2" />
          <circle cx="144" cy="20" r="4" fill="#34d399" />
          <line x1="303" y1="62" x2="303" y2="36" stroke="#34d399" strokeWidth="2" />
          <circle cx="303" cy="34" r="4" fill="#34d399" />
          <path d="M134 16 Q144 6 154 16" fill="none" stroke="#34d399" strokeWidth="1.5" opacity="0.8" />
          <path d="M126 10 Q144 -4 162 10" fill="none" stroke="#34d399" strokeWidth="1.2" opacity="0.5" />
          {/* Red de conexión entre torres */}
          <polyline
            points="67,92 144,70 224,104 303,78"
            fill="none"
            stroke="#22d3ee"
            strokeWidth="2"
            strokeDasharray="5 4"
          />
          {/* Tren ligero elevado */}
          <rect x="0" y="148" width="400" height="6" fill="#334155" />
          <rect x="20" y="78" width="8" height="76" fill="#475569" />
          <rect x="372" y="78" width="8" height="76" fill="#475569" />
          <rect x="150" y="132" width="112" height="16" rx="4" fill="#0e7490" stroke="#67e8f9" strokeWidth="1.5" />
          {[0, 1, 2, 3].map((i) => (
            <rect key={`train-${i}`} x={160 + i * 24} y="136" width="14" height="8" fill="#a5f3fc" />
          ))}
          {commonGround}
        </g>
      );
    case 4:
      return (
        <g data-testid="city-tier-scene-4" data-scene-feature="ecopolis-green-towers-turbines-solar-parks">
          <rect x="0" y="0" width="400" height="220" fill="#052e2b" />
          {/* Torres bioclimáticas verdes */}
          <rect x="56" y="74" width="44" height="116" rx="6" fill="#065f46" stroke="#34d399" strokeWidth="2" />
          <rect x="140" y="48" width="50" height="142" rx="8" fill="#047857" stroke="#6ee7b7" strokeWidth="2" />
          <rect x="228" y="86" width="42" height="104" rx="6" fill="#065f46" stroke="#34d399" strokeWidth="2" />
          <rect x="296" y="66" width="44" height="124" rx="6" fill="#047857" stroke="#6ee7b7" strokeWidth="2" />
          {[0, 1, 2, 3, 4].map((row) => (
            <g key={`eco-${row}`}>
              <rect x="148" y={62 + row * 22} width="34" height="8" fill="#a7f3d0" opacity="0.6" />
              <circle cx="156" cy={66 + row * 22} r="5" fill="#22c55e" />
              <circle cx="176" cy={66 + row * 22} r="5" fill="#22c55e" />
            </g>
          ))}
          {/* Parques elevados: jardineras en terrazas */}
          <rect x="48" y="104" width="60" height="8" rx="2" fill="#16a34a" />
          <circle cx="62" cy="100" r="7" fill="#22c55e" />
          <circle cx="88" cy="100" r="7" fill="#22c55e" />
          <rect x="220" y="116" width="58" height="8" rx="2" fill="#16a34a" />
          <circle cx="236" cy="112" r="7" fill="#22c55e" />
          <circle cx="262" cy="112" r="7" fill="#22c55e" />
          <rect x="288" y="98" width="60" height="8" rx="2" fill="#16a34a" />
          <circle cx="304" cy="94" r="7" fill="#22c55e" />
          <circle cx="332" cy="94" r="7" fill="#22c55e" />
          {/* Turbinas eólicas */}
          <line x1="26" y1="190" x2="26" y2="112" stroke="#a7f3d0" strokeWidth="3" />
          <path d="M26 112 L10 96 M26 112 L42 96 M26 112 L26 130" stroke="#a7f3d0" strokeWidth="3" strokeLinecap="round" />
          <line x1="364" y1="190" x2="364" y2="104" stroke="#a7f3d0" strokeWidth="3" />
          <path d="M364 104 L348 88 M364 104 L380 88 M364 104 L364 122" stroke="#a7f3d0" strokeWidth="3" strokeLinecap="round" />
          {/* Paneles solares */}
          <polygon points="116,186 130,166 168,166 154,186" fill="#38bdf8" stroke="#bae6fd" strokeWidth="1.5" />
          <line x1="139" y1="166" x2="139" y2="186" stroke="#bae6fd" strokeWidth="1" />
          {commonGround}
        </g>
      );
    case 5:
      return (
        <g data-testid="city-tier-scene-5" data-scene-feature="arcology-luminous-mega-structure">
          <rect x="0" y="0" width="400" height="220" fill="#0b1026" />
          {/* Halo luminoso y anillos */}
          <circle cx="200" cy="122" r="110" fill="#4c1d95" opacity="0.25" />
          <circle cx="200" cy="122" r="86" fill="none" stroke="#a78bfa" strokeWidth="2" opacity="0.6" />
          <circle cx="200" cy="122" r="64" fill="none" stroke="#22d3ee" strokeWidth="2" opacity="0.5" />
          {/* Megaestructura arcológica */}
          <polygon
            points="200,24 286,190 114,190"
            fill="#1e1b4b"
            stroke="#c4b5fd"
            strokeWidth="2.5"
          />
          <polygon
            points="200,50 262,190 138,190"
            fill="#312e81"
            stroke="#22d3ee"
            strokeWidth="1.5"
          />
          <rect x="180" y="76" width="40" height="76" rx="4" fill="#0e7490" stroke="#67e8f9" strokeWidth="2" />
          <line x1="200" y1="24" x2="200" y2="66" stroke="#e0e7ff" strokeWidth="2" />
          <circle cx="200" cy="20" r="6" fill="#a5f3fc" />
          {/* Torres satélite luminosas */}
          <rect x="44" y="106" width="36" height="84" fill="#172554" stroke="#818cf8" strokeWidth="2" />
          <rect x="52" y="118" width="20" height="8" fill="#67e8f9" opacity="0.7" />
          <rect x="52" y="136" width="20" height="8" fill="#67e8f9" opacity="0.7" />
          <rect x="52" y="154" width="20" height="8" fill="#67e8f9" opacity="0.7" />
          <rect x="318" y="96" width="38" height="94" fill="#172554" stroke="#818cf8" strokeWidth="2" />
          <rect x="326" y="110" width="22" height="8" fill="#67e8f9" opacity="0.7" />
          <rect x="326" y="128" width="22" height="8" fill="#67e8f9" opacity="0.7" />
          <rect x="326" y="146" width="22" height="8" fill="#67e8f9" opacity="0.7" />
          {/* Horizonte futurista */}
          <polyline points="0,190 44,190 60,168 84,190 114,190 138,172 164,190 236,190 262,172 286,190 318,190 338,168 356,190 400,190" fill="none" stroke="#a78bfa" strokeWidth="2" opacity="0.7" />
          {commonGround}
        </g>
      );
  }
}

/** Ilustración SVG modular de la ciudad según su Tier y megaproyectos. */
export function CityIllustration({ region }: CityIllustrationProps) {
  const completed = region.megaprojects.filter((project) => project.phase === "completed");
  const underConstruction = region.megaprojects.filter((project) => project.phase !== "completed");
  const tension = region.traits.includes("conflict_zone") || region.regionalOrder < 45;
  const catalog = createDefaultMegaprojectCatalog();
  const uniqueCatalog = createDefaultUniqueMegaprojectCatalog();
  const eraName = TIER_ERA_NAMES[region.tier];

  return (
    <svg
      viewBox="0 0 400 220"
      role="img"
      aria-labelledby="city-illustration-title"
      data-testid="city-illustration"
      data-tier={region.tier}
      className="h-auto w-full rounded-xl border border-slate-700 bg-slate-950"
    >
      <title id="city-illustration-title">
        {`Ilustración de ${region.name}: Tier ${region.tier} — ${eraName}`}
      </title>
      <TierScene tier={region.tier} />

      {tension && (
        <g data-testid="city-tension-warning" aria-label="Aviso de tensión en el horizonte">
          <rect x="292" y="12" width="96" height="26" rx="6" fill="#450a0a" opacity="0.9" stroke="#f87171" strokeWidth="1.5" />
          <polyline points="304,32 310,20 316,30 322,18 328,31" fill="none" stroke="#fca5a5" strokeWidth="2" />
          <text x="336" y="29" fontSize="10" fill="#fecaca" fontWeight="600">
            Tensión
          </text>
        </g>
      )}

      {underConstruction.length > 0 && (
        <g data-testid="city-construction-crane" aria-label="Obra en construcción">
          <line x1="356" y1="190" x2="356" y2="96" stroke="#fbbf24" strokeWidth="4" />
          <line x1="312" y1="104" x2="392" y2="104" stroke="#fbbf24" strokeWidth="4" />
          <line x1="356" y1="96" x2="384" y2="104" stroke="#fbbf24" strokeWidth="2" />
          <line x1="380" y1="104" x2="380" y2="130" stroke="#fde68a" strokeWidth="2" />
          <rect x="372" y="130" width="16" height="12" fill="#f59e0b" />
        </g>
      )}

      {completed.length > 0 && (
        <g data-testid="city-completed-emblems" aria-label="Megaproyectos completados">
          {completed.map((project, index) => {
            const definition =
              catalog[project.definitionId] ?? uniqueCatalog[String(project.definitionId)];
            const x = 12 + index * 40;
            return (
              <g
                key={project.instanceId}
                data-testid={`city-emblem-${project.definitionId}`}
                data-definition-id={project.definitionId}
              >
                <title>{definition?.name ?? project.definitionId}</title>
                <circle cx={x + 15} cy={204} r="13" fill="#0f172a" stroke="#34d399" strokeWidth="2" />
                <text
                  x={x + 15}
                  y={208}
                  textAnchor="middle"
                  fontSize="9"
                  fontWeight="700"
                  fill="#a7f3d0"
                >
                  {EMBLEM_GLYPHS[project.definitionId] ?? "OB"}
                </text>
              </g>
            );
          })}
        </g>
      )}
    </svg>
  );
}
