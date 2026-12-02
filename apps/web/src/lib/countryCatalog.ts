import { RAW_COUNTRY_PROFILES } from "@victoria/data";
import { CountryProfileSchema, type CountryId, type CountryProfile } from "@victoria/engine";

/** Perfiles validados una sola vez a partir de los datos crudos del paquete. */
export const COUNTRY_PROFILES: readonly CountryProfile[] = Object.freeze(
  RAW_COUNTRY_PROFILES.map((raw) => CountryProfileSchema.parse(raw)),
);

/** Perfiles jugables ordenados alfabéticamente en español. */
export const PLAYABLE_COUNTRY_PROFILES: readonly CountryProfile[] = Object.freeze(
  COUNTRY_PROFILES.filter((profile) => profile.playable).sort((a, b) =>
    a.name.localeCompare(b.name, "es"),
  ),
);

/** Regiones disponibles, derivadas de los perfiles jugables. */
export const PLAYABLE_REGIONS: readonly string[] = Object.freeze([
  ...new Set(PLAYABLE_COUNTRY_PROFILES.map((profile) => profile.region)),
]);

const BY_ID = new Map<CountryId, CountryProfile>(
  COUNTRY_PROFILES.map((profile) => [profile.id, profile]),
);

/** Perfil de país por código ISO3; `null` si el identificador no existe. */
export function getCountryProfile(id: CountryId | null): CountryProfile | null {
  return id === null ? null : (BY_ID.get(id) ?? null);
}
