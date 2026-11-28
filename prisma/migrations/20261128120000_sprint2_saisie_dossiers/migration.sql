-- Sprint 2A : saisie des dossiers (adresses structurées, factures, compteur de numérotation).
-- Les colonnes obligatoires sont ajoutées nullables, reprises depuis les données existantes, puis passées NOT NULL.

-- 1. Colonnes ajoutées (nullables le temps de la reprise)
ALTER TABLE "Mandant" ADD COLUMN     "addressLine1" TEXT,
ADD COLUMN     "addressLine2" TEXT,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "country" TEXT NOT NULL DEFAULT 'FR',
ADD COLUMN     "postalCode" TEXT;

ALTER TABLE "Convention" ADD COLUMN     "oneDossierPerClaim" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Debtor" ADD COLUMN     "addressLine1" TEXT,
ADD COLUMN     "addressLine2" TEXT,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "clientRef" TEXT,
ADD COLUMN     "clientRefKey" TEXT,
ADD COLUMN     "country" TEXT NOT NULL DEFAULT 'FR',
ADD COLUMN     "mandantId" TEXT,
ADD COLUMN     "postalCode" TEXT;

ALTER TABLE "Claim" ADD COLUMN     "entrustedAt" TIMESTAMP(3),
ADD COLUMN     "invoiceKey" TEXT,
ADD COLUMN     "invoiceRef" TEXT,
ADD COLUMN     "mandantId" TEXT,
ADD COLUMN     "notifiedAt" TIMESTAMP(3);

-- 2. Reprise des données existantes
-- Débiteur : mandant de son dossier le plus ancien
UPDATE "Debtor" d SET "mandantId" = x."mandantId"
FROM (
  SELECT DISTINCT ON ("debtorId") "debtorId", "mandantId"
  FROM "Dossier" ORDER BY "debtorId", "openedAt" ASC, "id" ASC
) x
WHERE x."debtorId" = d."id";

-- Débiteurs sans dossier : supprimés
DELETE FROM "Debtor" WHERE "mandantId" IS NULL;

-- Code client = ancienne référence mandant du dossier le plus ancien ; clé = majuscules sans espaces.
-- En cas de doublon au sein d'un mandant, seul le premier débiteur garde la clé (unicité).
WITH ref AS (
  SELECT DISTINCT ON ("debtorId") "debtorId", "mandantRef"
  FROM "Dossier" WHERE "mandantRef" IS NOT NULL AND btrim("mandantRef") <> ''
  ORDER BY "debtorId", "openedAt" ASC, "id" ASC
), ranked AS (
  SELECT d."id", btrim(r."mandantRef") AS "clientRef",
         upper(regexp_replace(r."mandantRef", '\s', '', 'g')) AS "clientRefKey",
         row_number() OVER (PARTITION BY d."mandantId", upper(regexp_replace(r."mandantRef", '\s', '', 'g')) ORDER BY d."id") AS rn
  FROM "Debtor" d JOIN ref r ON r."debtorId" = d."id"
)
UPDATE "Debtor" d SET "clientRef" = ranked."clientRef", "clientRefKey" = ranked."clientRefKey"
FROM ranked WHERE ranked."id" = d."id" AND ranked.rn = 1 AND ranked."clientRefKey" <> '';

UPDATE "Debtor" SET "addressLine1" = "address";

-- Créances : mandant et date de confiement du dossier, facture = référence synthétique
UPDATE "Claim" c SET "mandantId" = d."mandantId", "entrustedAt" = d."openedAt",
  "invoiceRef" = 'ANCIEN-' || c."id", "invoiceKey" = 'ANCIEN-' || c."id"
FROM "Dossier" d WHERE d."id" = c."dossierId";

-- 3. Contraintes et suppression des anciennes colonnes
ALTER TABLE "Debtor" ALTER COLUMN "mandantId" SET NOT NULL;
ALTER TABLE "Claim" ALTER COLUMN "mandantId" SET NOT NULL,
ALTER COLUMN "invoiceRef" SET NOT NULL,
ALTER COLUMN "invoiceKey" SET NOT NULL,
ALTER COLUMN "entrustedAt" SET NOT NULL;

ALTER TABLE "Debtor" DROP COLUMN "address";
ALTER TABLE "Dossier" DROP COLUMN "mandantRef";

-- CreateTable
CREATE TABLE "DossierCounter" (
    "organizationId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "last" INTEGER NOT NULL,

    CONSTRAINT "DossierCounter_pkey" PRIMARY KEY ("organizationId","year")
);

-- CreateIndex
CREATE UNIQUE INDEX "Claim_organizationId_mandantId_invoiceKey_key" ON "Claim"("organizationId", "mandantId", "invoiceKey");

-- CreateIndex
CREATE INDEX "Debtor_organizationId_mandantId_idx" ON "Debtor"("organizationId", "mandantId");

-- CreateIndex
CREATE UNIQUE INDEX "Debtor_mandantId_clientRefKey_key" ON "Debtor"("mandantId", "clientRefKey");

-- CreateIndex
CREATE UNIQUE INDEX "Debtor_mandantId_siren_key" ON "Debtor"("mandantId", "siren");

-- AddForeignKey
ALTER TABLE "Debtor" ADD CONSTRAINT "Debtor_mandantId_fkey" FOREIGN KEY ("mandantId") REFERENCES "Mandant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_mandantId_fkey" FOREIGN KEY ("mandantId") REFERENCES "Mandant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DossierCounter" ADD CONSTRAINT "DossierCounter_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
