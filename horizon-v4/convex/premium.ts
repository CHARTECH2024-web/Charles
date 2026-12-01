import { getAuthUserId } from "@convex-dev/auth/server"
import { v } from "convex/values"
import type { Id } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"
import { internalMutation, internalQuery, query } from "./_generated/server"
import {
  FREE_HISTORY_MONTHS,
  PREMIUM_HISTORY_MONTHS,
  PREMIUM_PLANS,
} from "./premiumPlans"

function currentMode(): "test" | "live" {
  const raw = process.env.VITE_STRIPE_MODE
  return raw === "live" ? "live" : "test"
}

const ACTIVE_STATUSES = new Set(["active", "trialing"])

/** Premium entitlement for the signed-in user. */
export const status = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    const plans = {
      monthly: {
        id: PREMIUM_PLANS.monthly.id,
        price: PREMIUM_PLANS.monthly.price,
        currency: PREMIUM_PLANS.monthly.currency,
        interval: PREMIUM_PLANS.monthly.interval,
      },
      yearly: {
        id: PREMIUM_PLANS.yearly.id,
        price: PREMIUM_PLANS.yearly.price,
        currency: PREMIUM_PLANS.yearly.currency,
        interval: PREMIUM_PLANS.yearly.interval,
      },
    }

    if (!userId) {
      return {
        ok: true as const,
        signedIn: false,
        premium: false,
        status: "none",
        currentPeriodEnd: null,
        plan: null,
        canManage: false,
        historyMonths: FREE_HISTORY_MONTHS,
        premiumHistoryMonths: PREMIUM_HISTORY_MONTHS,
        plans,
      }
    }

    const mode = currentMode()
    const rows = await ctx.db
      .query("premiumSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
    const row = rows
      .filter((entry) => entry.mode === mode)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]

    const premium = Boolean(
      row && ACTIVE_STATUSES.has(row.status) && row.currentPeriodEnd > Date.now(),
    )

    return {
      ok: true as const,
      signedIn: true,
      premium,
      status: row?.status ?? "none",
      currentPeriodEnd: row?.currentPeriodEnd ?? null,
      plan: row?.plan ?? null,
      canManage: Boolean(row?.stripeCustomerId),
      historyMonths: premium ? PREMIUM_HISTORY_MONTHS : FREE_HISTORY_MONTHS,
      premiumHistoryMonths: PREMIUM_HISTORY_MONTHS,
      plans,
    }
  },
})

/** True when the signed-in user may read the long history. */
export async function isPremiumUser(ctx: QueryCtx, userId: Id<"users">): Promise<boolean> {
  const rows = await ctx.db
    .query("premiumSubscriptions")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect()
  const mode = currentMode()
  return rows.some(
    (row) =>
      row.mode === mode &&
      ACTIVE_STATUSES.has(row.status) &&
      row.currentPeriodEnd > Date.now(),
  )
}

/** Webhook upsert: one row per subscription and mode. */
export const save = internalMutation({
  args: {
    userId: v.id("users"),
    stripeCustomerId: v.string(),
    stripeSubscriptionId: v.string(),
    plan: v.string(),
    status: v.string(),
    currentPeriodEnd: v.number(),
    mode: v.union(v.literal("test"), v.literal("live")),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("premiumSubscriptions")
      .withIndex("by_stripe_subscription", (q) =>
        q.eq("stripeSubscriptionId", args.stripeSubscriptionId),
      )
      .first()
    if (existing) {
      await ctx.db.patch(existing._id, { ...args, updatedAt: Date.now() })
      return
    }
    await ctx.db.insert("premiumSubscriptions", { ...args, updatedAt: Date.now() })
  },
})

/** Webhook: subscription cancelled or expired. */
export const cancel = internalMutation({
  args: {
    stripeSubscriptionId: v.string(),
    status: v.string(),
    currentPeriodEnd: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("premiumSubscriptions")
      .withIndex("by_stripe_subscription", (q) =>
        q.eq("stripeSubscriptionId", args.stripeSubscriptionId),
      )
      .first()
    if (!existing) return
    await ctx.db.patch(existing._id, {
      status: args.status,
      currentPeriodEnd: args.currentPeriodEnd,
      updatedAt: Date.now(),
    })
  },
})

/** Billing contact for the signed-in user (never exposed publicly). */
export const userContact = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId)
    return { email: user?.email ?? null, name: user?.name ?? null }
  },
})

/** Used by checkout to reuse the same payment customer across visits. */
export const customerForUser = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("premiumSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect()
    const mode = currentMode()
    const row = rows
      .filter((entry) => entry.mode === mode)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    return { customerId: row?.stripeCustomerId ?? null }
  },
})
