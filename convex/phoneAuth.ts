import { v } from "convex/values"
import type { Id } from "./_generated/dataModel"
import { internalMutation, internalQuery } from "./_generated/server"

/**
 * Phone credentials: the member signs up and signs in with a phone number and a
 * password. No SMS gateway is involved, so this works everywhere.
 */

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "")
  return digits.startsWith("+") ? `+${digits.slice(1)}` : digits
}

export const credentialForPhone = internalQuery({
  args: { phone: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("phoneCredentials")
      .withIndex("by_phone", (q) => q.eq("phone", args.phone))
      .unique()
    if (!row) return null
    return {
      userId: row.userId,
      hash: row.hash,
      failedAttempts: row.failedAttempts,
      lockedUntil: row.lockedUntil ?? null,
    }
  },
})

export const storeCredential = internalMutation({
  args: { userId: v.id("users"), phone: v.string(), hash: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("phoneCredentials")
      .withIndex("by_phone", (q) => q.eq("phone", args.phone))
      .unique()
    if (existing) {
      await ctx.db.patch(existing._id, {
        hash: args.hash,
        failedAttempts: 0,
        lockedUntil: undefined,
      })
      return { ok: true as const }
    }
    await ctx.db.insert("phoneCredentials", {
      userId: args.userId,
      phone: args.phone,
      hash: args.hash,
      failedAttempts: 0,
      createdAt: Date.now(),
    })
    return { ok: true as const }
  },
})

export const recordAttempt = internalMutation({
  args: { userId: v.id("users"), success: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("phoneCredentials")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first()
    if (!row) return
    if (args.success) {
      await ctx.db.patch(row._id, { failedAttempts: 0, lockedUntil: undefined })
      return
    }
    const failedAttempts = row.failedAttempts + 1
    await ctx.db.patch(row._id, {
      failedAttempts,
      ...(failedAttempts >= 5 ? { lockedUntil: Date.now() + 15 * 60 * 1000 } : {}),
    })
  },
})

export const setUserPhone = internalMutation({
  args: { userId: v.id("users"), phone: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.userId as Id<"users">, {
      phone: args.phone,
      phoneVerificationTime: Date.now(),
    })
  },
})
