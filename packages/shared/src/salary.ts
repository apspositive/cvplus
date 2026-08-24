/**
 * Salary expectations & the internal cost rating.
 *
 * A candidate publishes a CV with a salary expectation: an amount, a currency
 * and a rate (hour / day / month / year). From that we derive:
 *
 * - `annualized` — the expectation normalized to a yearly amount in the chosen
 *   currency (e.g. $60/h → $105,600/yr using 220 working days × 8 h).
 * - `annualizedUsd` — the same value converted to USD with the static internal
 *   FX table below (approximate, for comparison only — never shown to users).
 * - `level` — a coarse 1..5 **cost rating** used internally by HR to compare
 *   candidates at a glance. 1 = low cost, 5 = high cost.
 *
 * Everything here is pure client-agnostic TS so the API (rating computation,
 * storage) and the web/mobile apps (input preview, display) share one
 * implementation.
 */

export type SalaryRate = "hour" | "day" | "month" | "year";

export const SALARY_RATES: readonly SalaryRate[] = ["hour", "day", "month", "year"];

export interface SalaryExpectation {
  /** Positive number in the given currency (e.g. 60, 250, 4000, 48000). */
  amount: number;
  /** ISO 4217 currency code, e.g. "USD", "EUR", "UAH". */
  currency: string;
  /** The period the amount refers to. */
  rate: SalaryRate;
}

/** Internal cost rating derived from a salary expectation. */
export interface CostRating {
  /** 1 = low cost … 5 = high cost. */
  level: 1 | 2 | 3 | 4 | 5;
  /** Annualized amount in the chosen currency. */
  annualized: number;
  /** Annualized amount converted to USD (static internal rates, comparison only). */
  annualizedUsd: number;
}

/** ISO 4217 codes offered in the publish UI (free-form still allowed). */
export const CURRENCIES: readonly string[] = [
  "USD",
  "EUR",
  "GBP",
  "CHF",
  "PLN",
  "CZK",
  "UAH",
  "RUB",
  "KZT",
  "TRY",
  "JPY",
  "CNY",
  "INR",
  "CAD",
  "AUD",
  "BRL",
];

/** Working days per year used to annualize hourly/daily rates (internal only). */
export const WORK_DAYS_PER_YEAR = 220;
export const WORK_HOURS_PER_YEAR = WORK_DAYS_PER_YEAR * 8;

const RATE_FACTORS: Record<SalaryRate, number> = {
  hour: WORK_HOURS_PER_YEAR,
  day: WORK_DAYS_PER_YEAR,
  month: 12,
  year: 1,
};

/**
 * Approximate USD exchange rates for the internal rating only. These are
 * static ballpark figures — never shown to users, never used for payments.
 */
const FX_USD: Record<string, number> = {
  USD: 1,
  EUR: 1.08,
  GBP: 1.27,
  CHF: 1.13,
  PLN: 0.25,
  CZK: 0.043,
  UAH: 0.024,
  RUB: 0.011,
  KZT: 0.0021,
  TRY: 0.03,
  JPY: 0.0067,
  CNY: 0.14,
  INR: 0.012,
  CAD: 0.73,
  AUD: 0.66,
  BRL: 0.18,
};

/** Normalize a salary expectation to a yearly amount in its own currency. */
export function annualizeSalary(s: SalaryExpectation): number {
  return s.amount * RATE_FACTORS[s.rate];
}

/** Compute the internal 1..5 cost rating from a salary expectation. */
export function costRating(s: SalaryExpectation): CostRating {
  const annualized = annualizeSalary(s);
  const usd = annualized * (FX_USD[s.currency.toUpperCase()] ?? 1);
  let level: CostRating["level"] = 3;
  if (usd < 20000) level = 1;
  else if (usd < 40000) level = 2;
  else if (usd < 80000) level = 3;
  else if (usd < 140000) level = 4;
  else level = 5;
  return { level, annualized, annualizedUsd: Math.round(usd) };
}

/** Human-readable expectation, e.g. "60 USD / hour". */
export function formatSalary(s: SalaryExpectation | null | undefined): string {
  if (!s) return "";
  const amount = Number.isInteger(s.amount) ? String(s.amount) : s.amount.toFixed(2);
  return `${amount} ${s.currency.toUpperCase()} / ${s.rate}`;
}
