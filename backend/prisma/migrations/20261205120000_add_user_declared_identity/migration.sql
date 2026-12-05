-- 5 déc 2026 — Identité déclarée sur User (prénom, nom, date de naissance, pays).
-- Additive uniquement : 4 colonnes NULLABLE, sans valeur par défaut, sans index.
-- Aucun UPDATE : tous les comptes existants restent à NULL. `name` n'est pas touché.
ALTER TABLE "User" ADD COLUMN "firstName" TEXT;
ALTER TABLE "User" ADD COLUMN "lastName" TEXT;
ALTER TABLE "User" ADD COLUMN "dateOfBirth" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "country" TEXT;
