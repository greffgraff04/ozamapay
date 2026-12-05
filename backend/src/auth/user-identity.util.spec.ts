import {
  buildRegisterIdentity,
  normalizeNamePart,
  parseDeclaredDateOfBirth,
  socialNameParts,
} from './user-identity.util';

describe('buildRegisterIdentity — compat anciennes versions de l’app', () => {
  it('seul name (ancienne app) → name INCHANGÉ, nouvelles colonnes NULL', () => {
    const r = buildRegisterIdentity({ name: '  Chery   Elysee ' });
    expect(r.name).toBe('  Chery   Elysee '); // octet pour octet, comme avant
    expect(r).toMatchObject({ firstName: null, lastName: null, dateOfBirth: null, country: null });
  });

  it('nouvelle app : name toujours celui reçu, prénom/nom stockés normalisés', () => {
    const r = buildRegisterIdentity({
      name: 'ELYSEE CHERY',
      firstName: ' ELYSEE ',
      lastName: 'CHERY',
      dateOfBirth: '14/03/1988',
      country: 'Haïti',
    });
    expect(r.name).toBe('ELYSEE CHERY');
    expect(r.firstName).toBe('ELYSEE');
    expect(r.lastName).toBe('CHERY');
    expect(r.dateOfBirth!.toISOString()).toBe('1988-03-14T00:00:00.000Z');
    expect(r.country).toBe('Haïti');
  });

  it('name absent mais prénom+nom présents → même formule que l’app', () => {
    expect(buildRegisterIdentity({ firstName: 'Jean', lastName: 'Pierre' }).name).toBe('Jean Pierre');
  });

  it('un seul des deux (prénom OU nom) → les DEUX restent NULL, name inchangé', () => {
    expect(buildRegisterIdentity({ name: 'X Y', firstName: 'X' })).toMatchObject({ name: 'X Y', firstName: null, lastName: null });
    expect(buildRegisterIdentity({ name: 'X Y', lastName: 'Y', firstName: '   ' })).toMatchObject({ firstName: null, lastName: null });
  });

  it('date illisible → ignorée (NULL), jamais d’exception', () => {
    expect(buildRegisterIdentity({ name: 'A', dateOfBirth: 'n’importe quoi' }).dateOfBirth).toBeNull();
  });
});

describe('parseDeclaredDateOfBirth', () => {
  it('accepte JJ/MM/AAAA et AAAA-MM-JJ, minuit UTC', () => {
    expect(parseDeclaredDateOfBirth('01/02/1990')!.toISOString()).toBe('1990-02-01T00:00:00.000Z');
    expect(parseDeclaredDateOfBirth('1990-02-01')!.toISOString()).toBe('1990-02-01T00:00:00.000Z');
    expect(parseDeclaredDateOfBirth('1990-02-01T10:00:00Z')!.toISOString()).toBe('1990-02-01T00:00:00.000Z');
  });
  it('rejette dates impossibles, futures, avant 1900, types non-string', () => {
    expect(parseDeclaredDateOfBirth('31/02/1990')).toBeNull();
    expect(parseDeclaredDateOfBirth('01/01/2999')).toBeNull();
    expect(parseDeclaredDateOfBirth('01/01/1850')).toBeNull();
    expect(parseDeclaredDateOfBirth('1990/02/01')).toBeNull();
    expect(parseDeclaredDateOfBirth(19900201 as any)).toBeNull();
    expect(parseDeclaredDateOfBirth(undefined)).toBeNull();
  });
});

describe('normalizeNamePart / socialNameParts', () => {
  it('vide → null, espaces réduits', () => {
    expect(normalizeNamePart('')).toBeNull();
    expect(normalizeNamePart('  Jean   Marie ')).toBe('Jean Marie');
    expect(normalizeNamePart(null)).toBeNull();
  });
  it('social : chaque partie indépendante', () => {
    expect(socialNameParts('Marie', undefined)).toEqual({ firstName: 'Marie', lastName: null });
  });
});
