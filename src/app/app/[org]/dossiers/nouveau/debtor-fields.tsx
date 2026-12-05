"use client";

import { cloneElement, useId, type ChangeEvent, type ReactElement, type ReactNode } from "react";
import { STATUS_LABELS } from "@/lib/domain/dossier-status";
import type { DebtorDraft } from "./entry-draft";
import type { EntryController } from "./entry-shell";

type FieldControl = ReactElement<{ id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean }>;

/**
 * Champ libellé avec son erreur en dessous (partagé par les blocs de saisie) : l'intitulé est
 * associé au champ (`htmlFor` / `id`), l'erreur lui est rattachée (`aria-describedby`).
 */
export function Field({ label, error, className, children }: { label: string; error?: string; className?: string; children: FieldControl }) {
  const id = useId();
  const errorId = `${id}-erreur`;
  return (
    <div className={`block ${className ?? ""}`}>
      <label className="label" htmlFor={id}>{label}</label>
      {cloneElement(children, { id, ...(error && { "aria-describedby": errorId, "aria-invalid": true }) })}
      {error && <span id={errorId} className="mt-1 block text-xs text-red-600">{error}</span>}
    </div>
  );
}

const RULE_LABELS = { CLIENT_REF: "même code client", SIREN: "même SIREN", CONSUMER_CONTACT: "même nom et un contact commun" } as const;

/** Ce dont le bloc débiteur a besoin hors propositions (modification d’un débiteur existant). */
export type DebtorEditor = Pick<EntryController, "draft" | "apply" | "fieldErrors"> & { probe?: () => void };

/**
 * Bloc débiteur : type, identité, contacts, adresse. `identityLock` grise le type et le SIREN avec
 * la raison ; `children` vient sous l’adresse (la saisie y place la proposition de débiteur connu).
 */
export function DebtorFieldset({ entry, identityLock, children }: { entry: DebtorEditor; identityLock?: string; children?: ReactNode }) {
  const { draft, fieldErrors: errors } = entry;
  const d = draft.debtor;
  const set = (patch: Partial<Omit<DebtorDraft, "existingDebtorId">>) => entry.apply({ type: "setDebtor", patch });
  const text = (key: "name" | "siren" | "clientRef" | "emails" | "phones" | "addressLine1" | "addressLine2" | "postalCode" | "city" | "country", search = false) => ({
    value: d[key],
    onChange: (e: ChangeEvent<HTMLInputElement>) => set({ [key]: e.target.value }),
    onBlur: search ? entry.probe : undefined,
    className: "input",
  });

  return (
    <div className="space-y-3">
      <fieldset className="flex gap-4 text-sm">
        <legend className="label">Type de débiteur</legend>
        {([["COMPANY", "Entreprise"], ["CONSUMER", "Particulier"]] as const).map(([value, label]) => (
          <label key={value} className={`flex items-center gap-1.5 ${identityLock ? "text-slate-400" : ""}`}>
            <input type="radio" name="debtorType" disabled={identityLock !== undefined} checked={d.type === value} onChange={() => set({ type: value })} />
            {label}
          </label>
        ))}
      </fieldset>
      {identityLock && <p className="text-xs text-slate-500">{identityLock}</p>}

      <Field label="Nom / raison sociale" error={errors["debtor.name"]}><input {...text("name", true)} /></Field>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {d.type === "COMPANY" && (
          <Field label="SIREN" error={errors["debtor.siren"]}><input {...text("siren", true)} inputMode="numeric" disabled={identityLock !== undefined} /></Field>
        )}
        <Field label="Code client chez le mandant" error={errors["debtor.clientRef"]}><input {...text("clientRef", true)} /></Field>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Field label="Emails (séparés par des virgules)" error={errors["debtor.emails"]}><input {...text("emails", true)} /></Field>
        <Field label="Téléphones (séparés par des virgules)" error={errors["debtor.phones"]}><input {...text("phones", true)} /></Field>
      </div>
      <fieldset className="space-y-2">
        <legend className="label">Adresse postale</legend>
        <input {...text("addressLine1", true)} placeholder="Numéro et voie" aria-label="Adresse ligne 1" />
        <input {...text("addressLine2")} placeholder="Complément" aria-label="Adresse ligne 2" />
        <div className="grid grid-cols-3 gap-2">
          <input {...text("postalCode", true)} placeholder="Code postal" aria-label="Code postal" />
          <input {...text("city")} placeholder="Ville" aria-label="Ville" />
          <input {...text("country")} placeholder="Pays (FR)" aria-label="Pays (code à 2 lettres)" maxLength={2} />
        </div>
        {errors["debtor.address.country"] && <span className="block text-xs text-red-600">{errors["debtor.address.country"]}</span>}
      </fieldset>

      {children}
    </div>
  );
}

/** Bloc débiteur de la saisie, avec la proposition de débiteur déjà connu. */
export function DebtorFields({ entry }: { entry: EntryController }) {
  return <DebtorFieldset entry={entry}><DebtorMatch entry={entry} /></DebtorFieldset>;
}

/** Débiteur déjà connu chez ce mandant : « Oui, c'est lui » / « Non », et erreurs bloquantes. */
export function DebtorMatch({ entry }: { entry: EntryController }) {
  const d = entry.draft.debtor;
  const info = entry.debtor;
  return (
    <>
      {d.existingDebtorId !== undefined ? (
        <div className="rounded-md border border-indigo-200 bg-indigo-50 p-3 text-sm">
          <p>Débiteur déjà connu retenu : <strong>{d.name}</strong>. Ses coordonnées ont été reprises et restent modifiables.</p>
          <button type="button" className="btn-secondary mt-2" onClick={() => entry.rejectProposal(d.existingDebtorId!)} disabled={entry.busy}>
            Non, c’est un autre débiteur
          </button>
        </div>
      ) : (
        info?.proposals.map((p) => (
          <div key={p.debtorId} className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm">
            <p>Débiteur déjà connu chez ce mandant ? <strong>{p.name}</strong> ({RULE_LABELS[p.rule]})</p>
            {p.clientRefDiffers && (
              <p className="text-xs text-amber-900">
                {p.clientRef === null
                  ? `Code client différent : ce débiteur n’en a pas encore ; s’il s’agit bien de lui, le code saisi (${d.clientRef.trim()}) lui sera ajouté.`
                  : `Code client différent : ce débiteur a le code ${p.clientRef}, qui sera conservé (le code saisi ${d.clientRef.trim()} ne sera pas enregistré).`}
              </p>
            )}
            {p.dossiers.length > 0 && (
              <p className="text-xs text-slate-600">
                Dossiers : {p.dossiers.map((x) => `${x.reference} (${STATUS_LABELS[x.status]})`).join(", ")}
              </p>
            )}
            <div className="mt-2 flex gap-2">
              <button type="button" className="btn" onClick={() => entry.acceptProposal(p.debtorId)} disabled={entry.busy}>Oui, c’est lui</button>
              <button type="button" className="btn-secondary" onClick={() => entry.rejectProposal(p.debtorId)} disabled={entry.busy}>Non</button>
            </div>
          </div>
        ))
      )}
      {info && info.errors.length > 0 && (
        <ul className="space-y-1 text-sm text-red-600">{info.errors.map((e) => <li key={e}>{e}</li>)}</ul>
      )}
    </>
  );
}
