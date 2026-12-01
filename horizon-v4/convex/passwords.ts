import {
  getAuthSessionId,
  getAuthUserId,
  invalidateSessions,
} from "@convex-dev/auth/server"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import {
  action,
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server"
import {
  PASSWORD_MAX,
  PASSWORD_MIN,
  hashPassword,
} from "./passwordCrypto"

// After this many wrong passwords the account is locked for a while.
export const MAX_FAILED_ATTEMPTS = 5
export const LOCK_MS = 15 * 60 * 1000
const RECENT_AUTH_WINDOW_MS = 10 * 60 * 1000

// Password changes require a fresh sign-in, not merely an old open session.
export const recentUserId = internalQuery({
  args: {},
  handler: async (ctx) => {
    const [userId, sessionId] = await Promise.all([
      getAuthUserId(ctx),
      getAuthSessionId(ctx),
    ])
    if (!userId || !sessionId) return null
    const session = await ctx.db.get(sessionId)
    if (
      !session ||
      session.userId !== userId ||
      Date.now() - session._creationTime > RECENT_AUTH_WINDOW_MS
    ) {
      return null
    }
    return userId
  },
})

// --- Public: does the signed-in person have a password? ---------------------

export const status = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, code: "UNAUTHENTICATED" as const }
    const row = await ctx.db
      .query("passwordCredentials")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique()
    return { ok: true as const, hasPassword: row !== null }
  },
})

// --- Public: set or change the password (signed-in person only) -------------

export const setPassword = action({
  args: { password: v.string() },
  handler: async (
    ctx,
    args,
  ): Promise<
    | { ok: true }
    | {
        ok: false
        code:
          | "UNAUTHENTICATED"
          | "REAUTH_REQUIRED"
          | "PASSWORD_TOO_SHORT"
          | "PASSWORD_TOO_LONG"
      }
  > => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false, code: "UNAUTHENTICATED" }
    const recentlyAuthenticatedUserId = await ctx.runQuery(
      internal.passwords.recentUserId,
      {},
    )
    if (recentlyAuthenticatedUserId !== userId) {
      return { ok: false, code: "REAUTH_REQUIRED" }
    }
    if (args.password.length < PASSWORD_MIN) {
      return { ok: false, code: "PASSWORD_TOO_SHORT" }
    }
    if (args.password.length > PASSWORD_MAX) {
      return { ok: false, code: "PASSWORD_TOO_LONG" }
    }

    const hash = await hashPassword(args.password)
    const replaced = await ctx.runMutation(internal.passwords.storeHash, {
      userId,
      hash,
    })

    // Changing an existing password signs the other devices out.
    if (replaced) {
      const sessionId = await getAuthSessionId(ctx)
      if (sessionId) {
        await invalidateSessions(ctx, { userId, except: [sessionId] })
      }
    }
    return { ok: true }
  },
})

// --- Internal helpers used by the sign-in provider --------------------------

export const storeHash = internalMutation({
  args: { userId: v.id("users"), hash: v.string() },
  handler: async (ctx, args): Promise<boolean> => {
    const existing = await ctx.db
      .query("passwordCredentials")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique()
    const now = Date.now()
    if (existing) {
      await ctx.db.patch(existing._id, {
        hash: args.hash,
        failedAttempts: 0,
        lockedUntil: undefined,
        updatedAt: now,
      })
      return true
    }
    await ctx.db.insert("passwordCredentials", {
      userId: args.userId,
      hash: args.hash,
      failedAttempts: 0,
      updatedAt: now,
    })
    return false
  },
})

export const credentialForHandle = internalQuery({
  args: { handle: v.string() },
  handler: async (ctx, args) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_handle", (q) => q.eq("handle", args.handle))
      .unique()
    if (!profile) return null
    const row = await ctx.db
      .query("passwordCredentials")
      .withIndex("by_user", (q) => q.eq("userId", profile.userId))
      .unique()
    if (!row) return null
    return {
      userId: profile.userId,
      hash: row.hash,
      lockedUntil: row.lockedUntil ?? null,
    }
  },
})

export const recordAttempt = internalMutation({
  args: { userId: v.id("users"), success: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("passwordCredentials")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique()
    if (!row) return
    if (args.success) {
      await ctx.db.patch(row._id, {
        failedAttempts: 0,
        lockedUntil: undefined,
      })
      return
    }
    const failed = row.failedAttempts + 1
    if (failed >= MAX_FAILED_ATTEMPTS) {
      await ctx.db.patch(row._id, {
        failedAttempts: 0,
        lockedUntil: Date.now() + LOCK_MS,
      })
    } else {
      await ctx.db.patch(row._id, { failedAttempts: failed })
    }
  },
})
