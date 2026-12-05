/**
 * Premium plans sold as code: nothing is pre-created in the payment dashboard.
 * Prices are human readable (`3` = 3.00).
 */
export type PremiumPlanId = "monthly" | "yearly"

export type PremiumPlan = {
  id: PremiumPlanId
  price: number
  currency: string
  interval: "month" | "year"
  months: number
}

export const PREMIUM_PLANS: Record<PremiumPlanId, PremiumPlan> = {
  monthly: { id: "monthly", price: 5, currency: "usd", interval: "month", months: 1 },
  // 42 instead of 60: -30 % for a full year.
  yearly: { id: "yearly", price: 42, currency: "usd", interval: "year", months: 12 },
}

export const DEFAULT_PREMIUM_PLAN: PremiumPlanId = "monthly"

export function isPremiumPlan(value: string): value is PremiumPlanId {
  return value === "monthly" || value === "yearly"
}

/** Free accounts keep 12 months of history; premium unlocks 24 months. */
export const FREE_HISTORY_MONTHS = 12
export const PREMIUM_HISTORY_MONTHS = 24

/** Concrete limits per plan. Sizes in MB, voice in minutes, AI in messages/day. */
export type PlanLimits = {
  storageMb: number
  videoMb: number
  pdfMb: number
  voiceMinutes: number
  aiCreditsPerDay: number
  boostsPerMonth: number
  proPage: boolean
}

export const PLAN_LIMITS: Record<"free" | "monthly" | "yearly", PlanLimits> = {
  free: {
    storageMb: 200,
    videoMb: 25,
    pdfMb: 10,
    voiceMinutes: 3,
    aiCreditsPerDay: 15,
    boostsPerMonth: 0,
    proPage: false,
  },
  monthly: {
    storageMb: 5000,
    videoMb: 95,
    pdfMb: 50,
    voiceMinutes: 30,
    aiCreditsPerDay: 300,
    boostsPerMonth: 10,
    proPage: true,
  },
  yearly: {
    storageMb: 10000,
    videoMb: 95,
    pdfMb: 100,
    voiceMinutes: 60,
    aiCreditsPerDay: 600,
    boostsPerMonth: 30,
    proPage: true,
  },
}

/** CHARLES credit packs, bought once (card or mobile money). */
export type CreditPackId = "credits50" | "credits150" | "credits500"

export type CreditPack = {
  id: CreditPackId
  credits: number
  price: number
  currency: string
}

export const CREDIT_PACKS: Record<CreditPackId, CreditPack> = {
  credits50: { id: "credits50", credits: 50, price: 2, currency: "usd" },
  credits150: { id: "credits150", credits: 150, price: 5, currency: "usd" },
  credits500: { id: "credits500", credits: 500, price: 15, currency: "usd" },
}

export function isCreditPack(value: string): value is CreditPackId {
  return value === "credits50" || value === "credits150" || value === "credits500"
}

/** Operators accepted for manual mobile money payments. */
export const MOBILE_MONEY_OPERATORS = [
  "orange",
  "airtel",
  "mpesa",
  "afrimoney",
] as const

export type MobileMoneyOperator = (typeof MOBILE_MONEY_OPERATORS)[number]

export function isMobileMoneyOperator(value: string): value is MobileMoneyOperator {
  return (MOBILE_MONEY_OPERATORS as readonly string[]).includes(value)
}
