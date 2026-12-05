-- Sprint 2A (corrections) : date du premier passage en relance. Un dossier engagé ne redevient
-- jamais Prêt et reste en modification limitée (spec §9).
ALTER TABLE "Dossier" ADD COLUMN     "engagedAt" TIMESTAMP(3);

-- Reprise : date du premier passage journalisé vers un statut de relance, à défaut la date d'ouverture.
-- Statut de relance ou clos : engagé.
UPDATE "Dossier" d SET "engagedAt" = COALESCE(
  (SELECT MIN(e."createdAt") FROM "DossierEvent" e
    WHERE e."dossierId" = d."id" AND e."type" = 'STATUS_CHANGED'
      AND e."payload"->>'to' IN ('AMICABLE', 'FORMAL_NOTICE', 'TO_JUDICIAL', 'DISPUTED', 'PROMISED', 'PAYMENT_PLAN', 'INSOLVENCY')),
  d."openedAt")
WHERE d."status" NOT IN ('IMPORTED', 'INCOMPLETE', 'READY', 'ON_HOLD');

-- Suspendu : engagé seulement s'il a déjà été en relance.
UPDATE "Dossier" d SET "engagedAt" = x."at"
FROM (
  SELECT e."dossierId", MIN(e."createdAt") AS "at" FROM "DossierEvent" e
  WHERE e."type" = 'STATUS_CHANGED'
    AND e."payload"->>'to' IN ('AMICABLE', 'FORMAL_NOTICE', 'TO_JUDICIAL', 'DISPUTED', 'PROMISED', 'PAYMENT_PLAN', 'INSOLVENCY')
  GROUP BY e."dossierId"
) x
WHERE d."id" = x."dossierId" AND d."status" = 'ON_HOLD';
