import { RAW_COUNTRY_PROFILES } from "@victoria/data";
import { CountryProfileSchema, type CountryId, type CountryProfile } from "@victoria/engine";

/** Perfiles validados una sola vez a partir de los datos crudos del paquete. */
const PROFILES: readonly CountryProfile[] = Object.freeze(
  RAW_COUNTRY_PROFILES.map((raw) => CountryProfileSchema.parse(raw)),
);

const BY_ID = new Map<CountryId, CountryProfile>(PROFILES.map((profile) => [profile.id, profile]));

/** Perfil de país por código ISO3; `null` si el identificador no existe. */
export function getCountryProfile(id: CountryId | null): CountryProfile | null {
  return id === null ? null : (BY_ID.get(id) ?? null);
}
