// Èd pou tès lo 3 (PIN sèvè) — baz "User" simile an memwa ki respekte
// kondisyon WHERE TransactionPinService itilize yo (updateMany kondisyonèl
// atomik, menm garanti ak yon UPDATE … WHERE nan Postgres). Pa itilize an prod.
import * as bcrypt from 'bcrypt';

export type MemUser = {
  id: string;
  email: string;
  transactionPin: string | null;
  pinFailedAttempts: number;
  pinLockedUntil: Date | null;
};

export async function memUser(id: string, pin: string | null, email = `${id}@test.local`): Promise<MemUser> {
  return {
    id,
    email,
    transactionPin: pin ? await bcrypt.hash(pin, 4) : null,
    pinFailedAttempts: 0,
    pinLockedUntil: null,
  };
}

function matches(u: MemUser, where: any): boolean {
  if (where.id !== undefined && u.id !== where.id) return false;
  if (where.email !== undefined && u.email !== String(where.email).toLowerCase().trim()) return false;
  if ('pinLockedUntil' in where) {
    const c = where.pinLockedUntil;
    if (c === null) {
      if (u.pinLockedUntil !== null) return false;
    } else if (c?.lte !== undefined) {
      if (!(u.pinLockedUntil && u.pinLockedUntil.getTime() <= c.lte.getTime())) return false;
    }
  }
  if (where.pinFailedAttempts?.lt !== undefined && !(u.pinFailedAttempts < where.pinFailedAttempts.lt)) return false;
  return true;
}

function apply(u: MemUser, data: any) {
  for (const [k, v] of Object.entries<any>(data)) {
    if (v && typeof v === 'object' && 'increment' in v) (u as any)[k] += v.increment;
    else (u as any)[k] = v;
  }
}

export function memUserTable(users: MemUser[]) {
  const pinReads = { count: 0 };
  const table = {
    findUnique: async ({ where, select }: any) => {
      const u = users.find((x) => matches(x, where));
      if (!u) return null;
      if (select?.transactionPin) pinReads.count++;
      return { ...u };
    },
    updateMany: async ({ where, data }: any) => {
      let count = 0;
      for (const u of users) if (matches(u, where)) { apply(u, data); count++; }
      return { count };
    },
    update: async ({ where, data }: any) => {
      const u = users.find((x) => matches(x, where));
      if (!u) throw new Error('not found');
      apply(u, data);
      return { ...u };
    },
  };
  return { table, pinReads };
}
