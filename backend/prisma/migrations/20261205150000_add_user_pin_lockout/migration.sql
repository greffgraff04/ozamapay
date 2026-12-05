-- Odit sekirite lo 3 (n°9) — blokaj apre plizyè PIN tranzaksyon enkòrèk.
-- Additive only: 2 nouvo kolòn sou "User" ak valè pa defo (0 / NULL), menm
-- modèl ak "failedLoginAttempts"/"loginLockedUntil". Pa gen DROP, pa gen
-- okenn done ki chanje, pa gen balans ni tranzaksyon touche.
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "pinFailedAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "pinLockedUntil" TIMESTAMP(3);
