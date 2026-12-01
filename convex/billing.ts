import { getAuthUserId } from "@convex-dev/auth/server"
import { ConvexError, v } from "convex/values"
import type { Id } from "./_generated/dataModel"
import type { MutationCtx, QueryCtx } from "./_generated/server"
import { internalMutation, mutation, query } from "./_generated/server"
import { isAdminUser, requireAdmin } from "./admin"
import {
  CREDIT_PACKS,
  PLAN_LIMITS,
  PREMIUM_PLANS,
  isCreditPack,
  isMobileMoneyOperator,
  isPremiumPlan,
  type PlanLimits,
} from "./premiumPlans"

/**
 * Premium structure: plans, concrete limits, CHARLES credit packs and manual
 * mobile money payments reviewed by the admin.
 *
 * Free accounts keep messaging, connection requests and the whole Cahier:
 * only the limits below differ.
 */

type PlanId = "free" | "monthly" | "yearly"

const SETTINGS_KEY = "default"

/**
 * Default merchant numbers shown to paying members until the admin edits them.
 * Airtel Money is the real receiving number; the other operators still need to
 * be completed in the admin payment settings.
 */
const DEFAULT_OPERATORS = [
  {
    id: "orange",
    merchantNumber: "À COMPLÉTER",
    ussdCode: "À COMPLÉTER",
    instructions: "",
    enabled: true,
  },
  {
    id: "airtel",
    merchantNumber: "0975115817",
    ussdCode: "*128#",
    instructions: "Numéro de réception Airtel Money : 0975115817. Composez *128# pour payer.",
    enabled: true,
  },
  {
    id: "mpesa",
    merchantNumber: "À COMPLÉTER",
    ussdCode: "À COMPLÉTER",
    instructions: "",
    enabled: true,
  },
  {
    id: "afrimoney",
    merchantNumber: "À COMPLÉTER",
    ussdCode: "À COMPLÉTER",
    instructions: "",
    enabled: true,
  },
]
const ACTIVE_STATUSES = new Set(["active", "trialing"])
const DAY_MS = 24 * 60 * 60 * 1000

function currentMode(): "test" | "live" {
  const raw = process.env.VITE_STRIPE_MODE
  return raw === "live" ? "live" : "test"
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10)
}

function monthStart(): number {
  const now = new Date()
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
}

/** Active plan of a member, from Stripe or a validated mobile money payment. */
export async function planOf(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<{ plan: PlanId; until: number | null; adminGift: boolean }> {
  // The administrator account always has the top plan, free of charge and
  // without any payment request or subscription screen.
  if (await isAdminUser(ctx, userId)) {
    return { plan: "yearly", until: null, adminGift: true }
  }
  const mode = currentMode()
  const rows = await ctx.db
    .query("premiumSubscriptions")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect()
  const active = rows
    .filter(
      (row) =>
        row.mode === mode &&
        ACTIVE_STATUSES.has(row.status) &&
        row.currentPeriodEnd > Date.now(),
    )
    .sort((a, b) => b.currentPeriodEnd - a.currentPeriodEnd)[0]
  if (!active) return { plan: "free", until: null, adminGift: false }
  const plan: PlanId = active.plan === "yearly" ? "yearly" : "monthly"
  return { plan, until: active.currentPeriodEnd, adminGift: false }
}

export function limitsOf(plan: PlanId): PlanLimits {
  return PLAN_LIMITS[plan]
}

async function storageUsedBytes(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<number> {
  const posts = await ctx.db
    .query("posts")
    .withIndex("by_author", (q) => q.eq("authorId", userId))
    .collect()
  let total = 0
  for (const post of posts) {
    if (!post.mediaId) continue
    const file = await ctx.db.system.get(post.mediaId)
    total += file?.size ?? 0
  }
  return total
}

async function aiUsageToday(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<number> {
  const row = await ctx.db
    .query("aiUsage")
    .withIndex("by_user_day", (q) => q.eq("userId", userId).eq("day", todayKey()))
    .unique()
  return row?.count ?? 0
}

async function bonusCredits(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<number> {
  const rows = await ctx.db
    .query("creditGrants")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect()
  return rows.reduce((sum, row) => sum + row.credits, 0)
}

async function boostsThisMonth(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<number> {
  const rows = await ctx.db
    .query("boosts")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect()
  return rows.filter((row) => row.createdAt >= monthStart()).length
}

/** Everything the Premium page needs for the signed-in member. */
export const entitlement = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    const catalog = {
      plans: PREMIUM_PLANS,
      packs: CREDIT_PACKS,
      limits: PLAN_LIMITS,
    }
    if (!userId) {
      return {
        ok: true as const,
        signedIn: false,
        plan: "free" as PlanId,
        premium: false,
        adminGift: false,
        until: null,
        limits: PLAN_LIMITS.free,
        usage: { aiToday: 0, aiBonus: 0, storageBytes: 0, boostsThisMonth: 0 },
        catalog,
      }
    }
    const { plan, until, adminGift } = await planOf(ctx, userId)
    const [aiToday, aiBonus, storageBytes, boosts] = await Promise.all([
      aiUsageToday(ctx, userId),
      bonusCredits(ctx, userId),
      storageUsedBytes(ctx, userId),
      boostsThisMonth(ctx, userId),
    ])
    return {
      ok: true as const,
      signedIn: true,
      plan,
      premium: plan !== "free",
      adminGift,
      until,
      limits: PLAN_LIMITS[plan],
      usage: { aiToday, aiBonus, storageBytes, boostsThisMonth: boosts },
      catalog,
    }
  },
})

/** Daily CHARLES quota consumed by the assistant action. */
export const consumeAiCredit = internalMutation({
  args: {},
  handler: async (
    ctx,
  ): Promise<{ ok: boolean; remaining: number; limit: number; plan: PlanId }> => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false, remaining: 0, limit: 0, plan: "free" }
    const { plan } = await planOf(ctx, userId)
    const limit = PLAN_LIMITS[plan].aiCreditsPerDay
    const day = todayKey()
    const row = await ctx.db
      .query("aiUsage")
      .withIndex("by_user_day", (q) => q.eq("userId", userId).eq("day", day))
      .unique()
    const used = row?.count ?? 0

    if (used < limit) {
      if (row) await ctx.db.patch(row._id, { count: used + 1 })
      else await ctx.db.insert("aiUsage", { userId, day, count: 1 })
      return { ok: true, remaining: limit - used - 1, limit, plan }
    }

    // Daily quota spent: draw from purchased credit packs.
    const grants = await ctx.db
      .query("creditGrants")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
    const grant = grants.find((entry) => entry.credits > 0)
    if (!grant) return { ok: false, remaining: 0, limit, plan }
    await ctx.db.patch(grant._id, { credits: grant.credits - 1 })
    return { ok: true, remaining: 0, limit, plan }
  },
})

/** Merchant numbers and instructions. Editable by the admin only. */
export const paymentSettings = query({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db
      .query("paymentSettings")
      .withIndex("by_key", (q) => q.eq("key", SETTINGS_KEY))
      .unique()
    return {
      ok: true as const,
      currency: row?.currency ?? "CDF",
      monthlyAmount: row?.monthlyAmount ?? 14000,
      yearlyAmount: row?.yearlyAmount ?? 117600,
      operators: DEFAULT_OPERATORS.map((fallback) => {
        const stored = row?.operators.find((entry) => entry.id === fallback.id)
        return {
          id: fallback.id,
          merchantNumber: stored?.merchantNumber?.trim()
            ? stored.merchantNumber
            : fallback.merchantNumber,
          ussdCode: stored?.ussdCode?.trim() ? stored.ussdCode : fallback.ussdCode,
          instructions: stored?.instructions?.trim()
            ? stored.instructions
            : fallback.instructions,
          enabled: stored?.enabled ?? fallback.enabled,
        }
      }),
      updatedAt: row?.updatedAt ?? null,
    }
  },
})

export const savePaymentSettings = mutation({
  args: {
    currency: v.string(),
    monthlyAmount: v.number(),
    yearlyAmount: v.number(),
    operators: v.array(
      v.object({
        id: v.string(),
        merchantNumber: v.string(),
        ussdCode: v.string(),
        instructions: v.string(),
        enabled: v.optional(v.boolean()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireAdmin(ctx)
    const payload = {
      key: SETTINGS_KEY,
      currency: args.currency.trim().slice(0, 8) || "CDF",
      monthlyAmount: Math.max(0, Math.round(args.monthlyAmount)),
      yearlyAmount: Math.max(0, Math.round(args.yearlyAmount)),
      operators: args.operators.slice(0, 8).map((operator) => ({
        id: operator.id.trim().slice(0, 24),
        merchantNumber: operator.merchantNumber.trim().slice(0, 40),
        ussdCode: operator.ussdCode.trim().slice(0, 60),
        instructions: operator.instructions.trim().slice(0, 300),
        enabled: operator.enabled ?? true,
      })),
      updatedAt: Date.now(),
      updatedBy: userId,
    }
    const existing = await ctx.db
      .query("paymentSettings")
      .withIndex("by_key", (q) => q.eq("key", SETTINGS_KEY))
      .unique()
    if (existing) await ctx.db.patch(existing._id, payload)
    else await ctx.db.insert("paymentSettings", payload)
    return { ok: true as const }
  },
})

/** Member declares a mobile money payment: it stays pending until review. */
export const submitMobileMoney = mutation({
  args: {
    item: v.string(),
    operator: v.string(),
    phone: v.string(),
    transactionId: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) throw new ConvexError({ code: "UNAUTHENTICATED" })
    if (!isMobileMoneyOperator(args.operator)) {
      return { ok: false as const, code: "INVALID_OPERATOR" as const }
    }
    const phone = args.phone.replace(/[^\d+]/g, "")
    if (phone.replace(/\D/g, "").length < 8) {
      return { ok: false as const, code: "INVALID_PHONE" as const }
    }
    const transactionId = args.transactionId.trim().slice(0, 60)
    if (transactionId.length < 4) {
      return { ok: false as const, code: "INVALID_TRANSACTION" as const }
    }

    const settings = await ctx.db
      .query("paymentSettings")
      .withIndex("by_key", (q) => q.eq("key", SETTINGS_KEY))
      .unique()
    const currency = settings?.currency ?? "CDF"
    const operatorConfig = DEFAULT_OPERATORS.find((entry) => entry.id === args.operator)
    const storedOperator = settings?.operators.find((entry) => entry.id === args.operator)
    const merchantNumber =
      storedOperator?.merchantNumber?.trim() || operatorConfig?.merchantNumber || ""
    const operatorEnabled = storedOperator?.enabled ?? operatorConfig?.enabled ?? true
    if (!operatorEnabled || !merchantNumber || merchantNumber === "À COMPLÉTER") {
      return { ok: false as const, code: "OPERATOR_UNAVAILABLE" as const }
    }

    let itemKind: "plan" | "credits"
    let amount: number
    if (isPremiumPlan(args.item)) {
      itemKind = "plan"
      amount =
        args.item === "yearly"
          ? (settings?.yearlyAmount ?? 117600)
          : (settings?.monthlyAmount ?? 14000)
    } else if (isCreditPack(args.item)) {
      itemKind = "credits"
      amount = Math.round(CREDIT_PACKS[args.item].price * (settings?.monthlyAmount ?? 14000) / 5)
    } else {
      return { ok: false as const, code: "INVALID_ITEM" as const }
    }

    const mine = await ctx.db
      .query("mobileMoneyRequests")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
    if (mine.some((row) => row.status === "pending")) {
      return { ok: false as const, code: "ALREADY_PENDING" as const }
    }
    if (
      mine.some(
        (row) => row.transactionId.toLowerCase() === transactionId.toLowerCase(),
      )
    ) {
      return { ok: false as const, code: "DUPLICATE_TRANSACTION" as const }
    }

    const id = await ctx.db.insert("mobileMoneyRequests", {
      userId,
      item: args.item,
      itemKind,
      operator: args.operator,
      phone,
      transactionId,
      amount,
      currency,
      status: "pending",
      createdAt: Date.now(),
    })
    return { ok: true as const, id, amount, currency }
  },
})

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: true as const, items: [] }
    const rows = await ctx.db
      .query("mobileMoneyRequests")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(20)
    return {
      ok: true as const,
      items: rows.map((row) => ({
        id: row._id,
        item: row.item,
        itemKind: row.itemKind,
        operator: row.operator,
        phone: row.phone,
        transactionId: row.transactionId,
        amount: row.amount,
        currency: row.currency,
        status: row.status,
        createdAt: row.createdAt,
      })),
    }
  },
})

/** Admin inbox of payments to review. */
export const pendingRequests = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, isAdmin: false, items: [] }
    const user = await ctx.db.get(userId)
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique()
    const owner =
      user?.email?.toLowerCase() === "charlestechnology46@gmail.com" ||
      profile?.role === "admin"
    if (!owner) return { ok: false as const, isAdmin: false, items: [] }

    const rows = await ctx.db
      .query("mobileMoneyRequests")
      .withIndex("by_status_created", (q) => q.eq("status", "pending"))
      .order("desc")
      .take(50)
    const items: Array<{
      id: Id<"mobileMoneyRequests">
      item: string
      itemKind: "plan" | "credits"
      operator: string
      phone: string
      transactionId: string
      amount: number
      currency: string
      createdAt: number
      memberName: string
      memberEmail: string
    }> = []
    for (const row of rows) {
      const member = await ctx.db.get(row.userId)
      const memberProfile = await ctx.db
        .query("profiles")
        .withIndex("by_user", (q) => q.eq("userId", row.userId))
        .unique()
      items.push({
        id: row._id,
        item: row.item,
        itemKind: row.itemKind,
        operator: row.operator,
        phone: row.phone,
        transactionId: row.transactionId,
        amount: row.amount,
        currency: row.currency,
        createdAt: row.createdAt,
        memberName: memberProfile?.displayName ?? member?.name ?? member?.email ?? "Membre",
        memberEmail: member?.email ?? "",
      })
    }
    return { ok: true as const, isAdmin: true, items }
  },
})

/** Admin validates or rejects a payment; approval activates Premium at once. */
export const reviewRequest = mutation({
  args: {
    requestId: v.id("mobileMoneyRequests"),
    approve: v.boolean(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { userId: adminId } = await requireAdmin(ctx)
    const request = await ctx.db.get(args.requestId)
    if (!request) return { ok: false as const, code: "NOT_FOUND" as const }
    if (request.status !== "pending") {
      return { ok: false as const, code: "ALREADY_REVIEWED" as const }
    }

    const now = Date.now()
    await ctx.db.patch(request._id, {
      status: args.approve ? "approved" : "rejected",
      reviewedAt: now,
      reviewedBy: adminId,
      ...(args.note ? { note: args.note.trim().slice(0, 200) } : {}),
    })

    if (!args.approve) return { ok: true as const, status: "rejected" as const }

    if (request.itemKind === "plan" && isPremiumPlan(request.item)) {
      const months = PREMIUM_PLANS[request.item].months
      const mode = currentMode()
      const existing = await ctx.db
        .query("premiumSubscriptions")
        .withIndex("by_user", (q) => q.eq("userId", request.userId))
        .collect()
      const active = existing
        .filter((row) => row.mode === mode && row.currentPeriodEnd > now)
        .sort((a, b) => b.currentPeriodEnd - a.currentPeriodEnd)[0]
      const start = active ? active.currentPeriodEnd : now
      const currentPeriodEnd = start + months * 30 * DAY_MS
      const subscriptionId = `manual-${request._id}`
      const already = existing.find(
        (row) => row.stripeSubscriptionId === subscriptionId,
      )
      if (already) {
        await ctx.db.patch(already._id, {
          status: "active",
          currentPeriodEnd,
          updatedAt: now,
        })
      } else {
        await ctx.db.insert("premiumSubscriptions", {
          userId: request.userId,
          stripeCustomerId: "manual",
          stripeSubscriptionId: subscriptionId,
          plan: request.item,
          status: "active",
          currentPeriodEnd,
          mode,
          updatedAt: now,
        })
      }
    } else if (request.itemKind === "credits" && isCreditPack(request.item)) {
      await ctx.db.insert("creditGrants", {
        userId: request.userId,
        credits: CREDIT_PACKS[request.item].credits,
        source: `mobile-money-${request._id}`,
        createdAt: now,
      })
    }

    return { ok: true as const, status: "approved" as const }
  },
})

/** Boost one of my posts, within the monthly plan allowance. */
export const boostPost = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, code: "UNAUTHENTICATED" as const }
    const post = await ctx.db.get(args.postId)
    if (!post || post.authorId !== userId) {
      return { ok: false as const, code: "NOT_FOUND" as const }
    }
    const { plan } = await planOf(ctx, userId)
    const allowed = PLAN_LIMITS[plan].boostsPerMonth
    const used = await boostsThisMonth(ctx, userId)
    if (used >= allowed) return { ok: false as const, code: "NO_BOOSTS_LEFT" as const }
    await ctx.db.insert("boosts", { userId, postId: args.postId, createdAt: Date.now() })
    await ctx.db.patch(args.postId, { boostedAt: Date.now() })
    return { ok: true as const, remaining: allowed - used - 1 }
  },
})

/** Public pro page of a Premium member. */
export const proPage = query({
  args: { handle: v.string() },
  handler: async (ctx, args) => {
    const handle = args.handle.trim().toLowerCase().replace(/\.hz$/, "")
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_handle", (q) => q.eq("handle", handle))
      .unique()
    if (!profile) return { ok: false as const, code: "NOT_FOUND" as const }
    const { plan } = await planOf(ctx, profile.userId)
    if (plan === "free") return { ok: false as const, code: "NOT_PREMIUM" as const }
    return {
      ok: true as const,
      handle: profile.handle,
      displayName: profile.displayName,
      photoUrl: profile.photoUrl ?? null,
      verified: profile.verified === true,
      plan,
    }
  },
})
