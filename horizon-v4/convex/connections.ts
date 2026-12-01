import { getAuthUserId } from "@convex-dev/auth/server"
import { v } from "convex/values"
import type { Id } from "./_generated/dataModel"
import { internal } from "./_generated/api"
import type { MutationCtx, QueryCtx } from "./_generated/server"
import { mutation, query } from "./_generated/server"

/** Connection requests between members, with in-app notifications. */

async function requireUser(ctx: QueryCtx | MutationCtx): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx)
  if (!userId) throw new Error("UNAUTHENTICATED")
  return userId
}

async function displayName(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<string> {
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique()
  return profile?.displayName ?? "Un membre HORIZON"
}

export const request = mutation({
  args: {
    handle: v.optional(v.string()),
    toUserId: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx)
    let resolvedId: Id<"users"> | null = args.toUserId ?? null
    if (!resolvedId) {
      const handle = (args.handle ?? "").trim().toLowerCase().replace(/\.hz$/, "")
      const target = await ctx.db
        .query("profiles")
        .withIndex("by_handle", (q) => q.eq("handle", handle))
        .unique()
      if (!target) return { ok: false as const, code: "NO_MEMBER" as const }
      resolvedId = target.userId
    }
    const toUserId = resolvedId
    if (toUserId === userId) return { ok: false as const, code: "SELF" as const }

    const existing = await ctx.db
      .query("connections")
      .withIndex("by_pair", (q) =>
        q.eq("fromId", userId).eq("toId", toUserId),
      )
      .first()
    if (existing?.status === "accepted") return { ok: true as const, status: "accepted" as const }
    if (existing?.status === "pending") return { ok: true as const, status: "pending" as const }

    // A reverse pending request means the other member already asked: accept it.
    const reverse = await ctx.db
      .query("connections")
      .withIndex("by_pair", (q) =>
        q.eq("fromId", toUserId).eq("toId", userId),
      )
      .first()
    if (reverse?.status === "pending") {
      await ctx.db.patch(reverse._id, { status: "accepted", respondedAt: Date.now() })
      await ctx.runMutation(internal.notifications.push, {
        userId: toUserId,
        kind: "connection",
        title: "Demande acceptée",
        body: `${await displayName(ctx, userId)} a accepté votre demande de connexion.`,
        href: "/connect",
      })
      return { ok: true as const, status: "accepted" as const }
    }

    if (existing) {
      await ctx.db.patch(existing._id, {
        status: "pending",
        createdAt: Date.now(),
      })
    } else {
      await ctx.db.insert("connections", {
        fromId: userId,
        toId: toUserId,
        status: "pending",
        createdAt: Date.now(),
      })
    }

    await ctx.runMutation(internal.notifications.push, {
      userId: toUserId,
      kind: "connection",
      title: "Nouvelle demande de connexion",
      body: `${await displayName(ctx, userId)} souhaite se connecter avec vous.`,
      href: "/connect",
    })
    return { ok: true as const, status: "pending" as const }
  },
})

export const respond = mutation({
  args: {
    connectionId: v.id("connections"),
    accept: v.boolean(),
  },
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx)
    const row = await ctx.db.get(args.connectionId)
    if (!row || row.toId !== userId) return { ok: false as const }
    if (row.status !== "pending") return { ok: false as const }

    await ctx.db.patch(row._id, {
      status: args.accept ? "accepted" : "declined",
      respondedAt: Date.now(),
    })

    await ctx.runMutation(internal.notifications.push, {
      userId: row.fromId,
      kind: "connection",
      title: args.accept ? "Demande acceptée" : "Demande refusée",
      body: args.accept
        ? `${await displayName(ctx, userId)} a accepté votre demande de connexion.`
        : `${await displayName(ctx, userId)} n'a pas accepté votre demande.`,
      href: "/connect",
    })
    return { ok: true as const }
  },
})

/** Requests waiting for me, requests I sent, and accepted contacts. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { incoming: [], outgoing: [], accepted: [] }

    const incomingRows = await ctx.db
      .query("connections")
      .withIndex("by_to", (q) => q.eq("toId", userId))
      .collect()
    const outgoingRows = await ctx.db
      .query("connections")
      .withIndex("by_from", (q) => q.eq("fromId", userId))
      .collect()

    const pendingIncoming = incomingRows.filter((row) => row.status === "pending")
    const pendingOutgoing = outgoingRows.filter((row) => row.status === "pending")
    const acceptedRows = [...incomingRows, ...outgoingRows].filter(
      (row) => row.status === "accepted",
    )

    const ids = new Set<Id<"users">>()
    for (const row of pendingIncoming) ids.add(row.fromId)
    for (const row of pendingOutgoing) ids.add(row.toId)
    for (const row of acceptedRows) {
      ids.add(row.fromId === userId ? row.toId : row.fromId)
    }

    const people = new Map<
      Id<"users">,
      { userId: Id<"users">; name: string; handle: string }
    >()
    for (const id of ids) {
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_user", (q) => q.eq("userId", id))
        .unique()
      people.set(id, {
        userId: id,
        name: profile?.displayName ?? "Membre HORIZON",
        handle: profile ? `${profile.handle}.HZ` : "",
      })
    }

    const pick = (id: Id<"users">) =>
      people.get(id) ?? { userId: id, name: "Membre HORIZON", handle: "" }

    return {
      incoming: pendingIncoming.map((row) => ({
        id: row._id,
        person: pick(row.fromId),
        createdAt: row.createdAt,
      })),
      outgoing: pendingOutgoing.map((row) => ({
        id: row._id,
        person: pick(row.toId),
        createdAt: row.createdAt,
      })),
      accepted: acceptedRows.map((row) => ({
        id: row._id,
        person: pick(row.fromId === userId ? row.toId : row.fromId),
      })),
    }
  },
})

/** State of my relations, used to label the buttons on the Connect page. */
export const states = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return {}
    const outgoing = await ctx.db
      .query("connections")
      .withIndex("by_from", (q) => q.eq("fromId", userId))
      .collect()
    const incoming = await ctx.db
      .query("connections")
      .withIndex("by_to", (q) => q.eq("toId", userId))
      .collect()
    const map: Record<string, "pending" | "incoming" | "accepted"> = {}
    const handleOf = async (id: Id<"users">) => {
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_user", (q) => q.eq("userId", id))
        .unique()
      return profile?.handle ?? null
    }
    for (const row of outgoing) {
      const handle = await handleOf(row.toId)
      if (!handle) continue
      if (row.status === "pending") map[handle] = "pending"
      if (row.status === "accepted") map[handle] = "accepted"
    }
    for (const row of incoming) {
      const handle = await handleOf(row.fromId)
      if (!handle) continue
      if (row.status === "pending") map[handle] = "incoming"
      if (row.status === "accepted") map[handle] = "accepted"
    }
    return map
  },
})
