# Salary expectations & the internal cost rating

When a candidate **publishes** a CV, salary expectations are **mandatory**:
the API rejects a publish without them (HTTP 400). The expectation is stored
in the published snapshot and converted into an internal **cost rating** that
HRs use to compare candidates at a glance.

## The expectation

A salary expectation has three fields (`SalaryExpectation` in
`packages/shared/src/salary.ts`):

| Field | Meaning | Example |
| --- | --- | --- |
| `amount` | A positive number | `60`, `250`, `4000`, `48000` |
| `currency` | ISO 4217 code (the publish UI offers common codes, free-form allowed) | `USD`, `EUR`, `UAH` |
| `rate` | The period the amount refers to | `hour` \| `day` \| `month` \| `year` |

## Annualization

The expectation is normalized to a yearly amount in its own currency
(`annualizeSalary`):

| Rate | Factor | Rationale |
| --- | --- | --- |
| `hour` | × 1,760 | 220 working days × 8 h |
| `day` | × 220 | working days per year |
| `month` | × 12 | months per year |
| `year` | × 1 | as-is |

Example: `$60 / hour` → `$105,600 / year`.

## The cost rating

`costRating(salary)` derives:

- `annualized` — the yearly amount in the chosen currency,
- `annualizedUsd` — the same value converted to USD with a **static internal
  FX table** (approximate, for comparison only — never shown to users, never
  used for payments),
- `level` — a coarse **1..5** band:

| Band | Annualized USD |
| --- | --- |
| 1 (low) | < $20k |
| 2 | $20k – 40k |
| 3 | $40k – 80k |
| 4 | $80k – 140k |
| 5 (high) | ≥ $140k |

Unknown currencies fall back to a 1:1 USD assumption. Everything is pure
client-agnostic TS, so the API (validation + storage) and the web/mobile apps
(live preview in the publish form, display for HRs) share one implementation.

## What HRs see

Once published, the salary expectation and the cost rating appear in:

- the HR search results (`GET /api/hr/candidates` → `HrCandidateItem.salary` /
  `costRating`) and the candidate detail (`HrCandidateDetail`),
- the HR UI: search cards and the CV viewer show `4000 USD / month · cost 3/5`.

The candidate sees the same information while publishing (the form shows a
live "annualized + cost rating" preview) and in the **History** panel's
published state.

## Privacy

Salary expectations are personal data: they are only shared with HRs **after**
the candidate publishes. Unpublishing removes the snapshot (and therefore the
salary) from HR search immediately. See
[security-and-collaboration.md](security-and-collaboration.md).
