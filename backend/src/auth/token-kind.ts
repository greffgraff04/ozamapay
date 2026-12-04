// 04/12/2026 — Odit sekirite n°2 : jeton tanporè yo (2FA admin `is2FATemp`,
// defi nouvo aparèy `purpose: 'device_challenge'`, chanjman telefòn
// `purpose: 'phone_change_challenge'`, ak nenpòt lòt jeton ki gen yon `purpose`)
// siyen ak menm kle ak vrè jeton koneksyon an. Yo dwe aksepte SÈLMAN sou wout
// verifikasyon ki koresponn lan (ki li yo nan kò demann lan ak jwtService.verify
// + tcheke purpose la), JANM kòm jeton konplè (Authorization: Bearer).
//
// Vrè jeton aksè yo (signToken / sesyon mobil) pa janm gen `purpose` ni
// `is2FATemp` : yo pa chanje, okenn kliyan pa dekonekte.
export function isTemporaryTokenPayload(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const p = payload as Record<string, unknown>;
  if (p.is2FATemp !== undefined && p.is2FATemp !== false) return true;
  if (p.purpose !== undefined && p.purpose !== null) return true;
  return false;
}
