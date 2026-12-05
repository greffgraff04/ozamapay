-- 5 déc 2026 — Sekirite lo 3B : flux "PIN oublié".
-- Additive SÈLMAN : ajoute yon valè 'RESET_PIN' nan enum OtpPurpose, pou kòd
-- reyinisyalizasyon PIN yo estoke nan menm tab OtpCode ak lòt OTP yo.
-- Okenn kolonn, okenn done egzistan modifye.
ALTER TYPE "OtpPurpose" ADD VALUE IF NOT EXISTS 'RESET_PIN';
