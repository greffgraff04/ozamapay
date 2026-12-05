// 5 déc 2026 — Identité déclarée à l'inscription (prénom, nom, date de
// naissance, pays) stockée À CÔTÉ de User.name, jamais à sa place.
//
// Règles (non négociables, voir décision CEO du 05/12) :
//  • User.name garde EXACTEMENT son contenu et son format d'aujourd'hui.
//  • Anciennes versions de l'app (seul `name` envoyé) → comportement
//    identique, nouvelles colonnes à NULL.
//  • Rien d'existant n'est découpé ni deviné : ces helpers ne servent qu'à la
//    CRÉATION d'un compte.
//  • Une valeur illisible est ignorée (NULL), elle ne fait JAMAIS échouer une
//    inscription.
//
// Fonctions pures, sans accès base, testées dans user-identity.util.spec.ts.

export interface DeclaredIdentity {
  firstName: string | null;
  lastName: string | null;
  dateOfBirth: Date | null;
  country: string | null;
}

// '' / espaces / non-string → null ; sinon trim + espaces multiples réduits.
export function normalizeNamePart(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().replace(/\s+/g, ' ');
  return v === '' ? null : v;
}

// Accepte "JJ/MM/AAAA" (format de l'app mobile) et "AAAA-MM-JJ" (ISO, avec ou
// sans heure). Date de calendrier stricte (pas de 31/02), stockée à minuit
// UTC comme Kyc.dateOfBirth. Tout le reste → null.
export function parseDeclaredDateOfBirth(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  let y: number, m: number, d: number;
  let match = v.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (match) {
    d = Number(match[1]);
    m = Number(match[2]);
    y = Number(match[3]);
  } else {
    match = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/);
    if (!match) return null;
    y = Number(match[1]);
    m = Number(match[2]);
    d = Number(match[3]);
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  ) {
    return null;
  }
  // Bornes de bon sens : pas dans le futur, pas avant 1900.
  if (y < 1900 || date.getTime() > Date.now()) return null;
  return date;
}

// Inscription email/mot de passe (RegisterDto).
// - name : TOUJOURS dto.name tel que reçu, comme avant (RegisterDto l'exige
//   toujours ; l'app le construit déjà en `${firstName} ${lastName}`.trim()).
//   Filet de sécurité seulement si name manquait : même formule que l'app, sur
//   les valeurs brutes.
// - firstName ET lastName présents → stockés (normalisés) ; sinon les deux NULL
//   (jamais un seul des deux).
// dateOfBirth / country sont indépendants : stockés s'ils sont lisibles.
export function buildRegisterIdentity(dto: {
  name?: string;
  firstName?: unknown;
  lastName?: unknown;
  dateOfBirth?: unknown;
  country?: unknown;
}): DeclaredIdentity & { name: string | undefined } {
  const firstName = normalizeNamePart(dto.firstName);
  const lastName = normalizeNamePart(dto.lastName);
  const both = firstName !== null && lastName !== null;
  const nameFromParts = both ? `${dto.firstName} ${dto.lastName}`.trim() : undefined;
  return {
    name: dto.name !== undefined && dto.name !== null && dto.name !== '' ? dto.name : nameFromParts ?? dto.name,
    firstName: both ? firstName : null,
    lastName: both ? lastName : null,
    dateOfBirth: parseDeclaredDateOfBirth(dto.dateOfBirth),
    country: normalizeNamePart(dto.country),
  };
}

// Connexion Google/Apple mobile : le fournisseur donne prénom et nom séparés.
// Chacun est stocké tel quel (NULL si absent). name est construit ailleurs,
// inchangé.
export function socialNameParts(
  given: unknown,
  family: unknown,
): { firstName: string | null; lastName: string | null } {
  return { firstName: normalizeNamePart(given), lastName: normalizeNamePart(family) };
}
