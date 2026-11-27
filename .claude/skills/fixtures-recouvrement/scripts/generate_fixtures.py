#!/usr/bin/env python3
"""Génère des données fictives de recouvrement (débiteurs, factures, paiements)."""
import argparse, json, math, os, random
from datetime import date, timedelta

FIRST = ["Camille", "Louis", "Emma", "Hugo", "Léa", "Jules", "Chloé", "Lucas", "Manon", "Nathan"]
LAST = ["Martin", "Bernard", "Dubois", "Moreau", "Laurent", "Simon", "Michel", "Lefebvre", "Leroy", "Roux"]
CO_PREFIX = ["Atelier", "Groupe", "Studio", "Cabinet", "Société", "Maison", "Agence"]
CO_SUFFIX = ["Horizon", "Lumen", "Alpha", "Boréal", "Cèdre", "Nova", "Delta", "Azur", "Orion", "Vertige"]
PROFILES = [("good", .55), ("after_reminder", .25), ("late", .12), ("dispute", .05), ("bad", .03)]

def pick_profile(r):
    x, acc = r.random(), 0
    for name, p in PROFILES:
        acc += p
        if x < acc:
            return name
    return "good"

def fake_siren(r):
    digits = [r.randint(0, 9) for _ in range(8)]
    total = 0
    for i, d in enumerate(digits):
        v = d * 2 if i % 2 == 1 else d
        total += v - 9 if v > 9 else v
    for c in range(10):
        v = c * 2
        if (total + (v - 9 if v > 9 else v)) % 10 == 0:
            return "".join(map(str, digits)) + str(c)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--debtors", type=int, default=50)
    ap.add_argument("--months", type=int, default=12)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--b2c-ratio", type=float, default=0.2)
    ap.add_argument("--out", default="./fixtures")
    a = ap.parse_args()
    r = random.Random(a.seed)
    today = date.today()
    start = today - timedelta(days=30 * a.months)
    debtors, invoices, payments = [], [], []
    inv_no = 1
    for i in range(a.debtors):
        consumer = r.random() < a.b2c_ratio
        if consumer:
            name = f"{r.choice(FIRST)} {r.choice(LAST)}"
        else:
            name = f"{r.choice(CO_PREFIX)} {r.choice(CO_SUFFIX)} {r.choice(['SAS', 'SARL', 'SA'])}"
        d = {
            "id": f"deb_{i+1:04d}", "type": "CONSUMER" if consumer else "COMPANY", "name": name,
            "siren": None if consumer else fake_siren(r),
            "email": f"compta{i+1}@example.com", "phone": f"+33 6 39 98 {r.randint(10,99)} {r.randint(10,99)}",
            "profile": pick_profile(r), "fictional": True,
        }
        debtors.append(d)
        median = 15000 if consumer else 120000  # centimes
        n_inv = r.randint(2, 4 * a.months // 3 + 2)
        for _ in range(n_inv):
            issue = start + timedelta(days=r.randint(0, (today - start).days))
            terms = r.choices([30, 45, 0], [.6, .25, .15])[0]
            due = issue + timedelta(days=terms)
            if terms == 45:  # 45 jours fin de mois (approximation)
                nm = (due.replace(day=28) + timedelta(days=4))
                due = nm - timedelta(days=nm.day)
            amount = max(1000, int(r.lognormvariate(math.log(median), 0.7)))
            inv = {"id": f"inv_{inv_no:05d}", "number": f"F-{issue.year}-{inv_no:05d}", "debtorId": d["id"],
                   "issueDate": issue.isoformat(), "dueDate": due.isoformat(), "currency": "EUR",
                   "amountTotal": amount, "amountPaid": 0, "disputed": False}
            p = d["profile"]
            delay = {"good": r.randint(-5, 5), "after_reminder": r.randint(5, 20),
                     "late": r.randint(30, 90), "dispute": None, "bad": None}[p]
            if p == "dispute" and r.random() < .5:
                inv["disputed"] = True
            elif delay is not None:
                paid_at = due + timedelta(days=delay)
                if paid_at <= today:
                    partial = r.random() < .08
                    first = amount // 2 if partial else amount
                    payments.append({"id": f"pay_{len(payments)+1:05d}", "invoiceId": inv["id"], "amount": first,
                                     "paidAt": paid_at.isoformat(), "method": r.choice(["transfer", "card", "sepa_debit"])})
                    inv["amountPaid"] = first
                    if partial and paid_at + timedelta(days=15) <= today:
                        payments.append({"id": f"pay_{len(payments)+1:05d}", "invoiceId": inv["id"], "amount": amount - first,
                                         "paidAt": (paid_at + timedelta(days=15)).isoformat(), "method": "transfer"})
                        inv["amountPaid"] = amount
            invoices.append(inv)
            inv_no += 1
    os.makedirs(a.out, exist_ok=True)
    for fname, data in [("debtors.json", debtors), ("invoices.json", invoices), ("payments.json", payments)]:
        with open(os.path.join(a.out, fname), "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
    print(f"{len(debtors)} débiteurs, {len(invoices)} factures, {len(payments)} paiements → {a.out}")

if __name__ == "__main__":
    main()
