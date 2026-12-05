// 05/12/2026 — Odit sekirite n°6 (doub depans kat).
//
// Ansyen modèl la : li balans lan (SELECT), konpare, epi debite nan yon lòt
// etap (UPDATE san kondisyon). 5 demann an menm tan te ka tout pase tchèk la
// anvan okenn debi → wallet negatif, founisè a resevwa 5 rechaj reyèl.
//
// Isit la, kondisyon balans lan fè pati WHERE UPDATE a menm (menm patwon ak
// kat kado ak operasyon ajan yo) : Postgres vewouye liy lan pandan UPDATE a,
// donk sèlman demann ki jwenn ase kòb nan moman ekriti a ka debite.
// Retounen false si balans lan pa sifi (oswa wallet la pa egziste) — moun ki
// rele a voye MENM mesaj "balans ensifizan" ki te deja egziste a.

type WalletWhere = { userId: string } | { id: string };

export async function debitWalletIfSufficient(
  tx: { wallet: { updateMany: (args: any) => Promise<{ count: number }> } },
  where: WalletWhere,
  amount: number,
): Promise<boolean> {
  if (!(amount > 0)) return true; // anyen pou debite (egz. kat kado manm fondatè)
  const res = await tx.wallet.updateMany({
    where: { ...where, balance: { gte: amount } },
    data: { balance: { decrement: amount } },
  });
  return res.count === 1;
}

// Kadna nan memwa pa kle (egz. userId) : yon sèl operasyon an kou alafwa pou
// menm kle a ; yon dezyèm demann pandan premye a ap travay refize touswit
// (pa mete l an atant). Sifi paske backend la woule sou YON SÈL enstans
// Render ; si n pase a plizyè enstans, fò ranplase l pa yon kadna an baz.
export class InFlightKeyLock {
  private readonly keys = new Set<string>();

  tryAcquire(key: string): boolean {
    if (this.keys.has(key)) return false;
    this.keys.add(key);
    return true;
  }

  release(key: string): void {
    this.keys.delete(key);
  }

  isHeld(key: string): boolean {
    return this.keys.has(key);
  }
}
