-- 3 déc 2026 — Décision CEO : ne plus stocker les pièces d'identité Sumsub sur
-- ImageKit. On enregistre seulement une référence (inspectionId + imageId du
-- document APPROUVÉ) ; l'image est téléchargée en mémoire à la création de carte.
-- Additif, non destructif : deux colonnes nullable. NULL pour tout KYC maison.
ALTER TABLE "Kyc" ADD COLUMN "sumsubInspectionId" TEXT;
ALTER TABLE "Kyc" ADD COLUMN "sumsubImageId" TEXT;
