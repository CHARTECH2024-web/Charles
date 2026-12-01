"use node"

import { getAuthUserId } from "@convex-dev/auth/server"
import { ConvexError, v } from "convex/values"
import Stripe from "stripe"
import { internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import type { ActionCtx } from "./_generated/server"
import { action, internalAction } from "./_generated/server"
import { isPremiumPlan, PREMIUM_PLANS } from "./premiumPlans"

const ZERO_DECIMAL = new Set([
  "bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf",
  "ugx", "vnd", "vuv", "xaf", "xof", "xpf",
])
const THREE_DECIMAL = new Set(["bhd", "kwd", "omr"])

/** Human readable price (3.00) to the smallest currency unit (300). */
export function toUnitAmount(price: number, currency: string): number {
  const code = currency.toLowerCase()
  if (ZERO_DECIMAL.has(code)) return Math.round(price)
  if (THREE_DECIMAL.has(code)) return Math.round(price * 1000)
  return Math.round(price * 100)
}

function currentMode(): "test" | "live" {
  return process.env.VITE_STRIPE_MODE === "live" ? "live" : "test"
}

function stripeClient(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new ConvexError({ code: "PAYMENTS_NOT_CONFIGURED" })
  return new Stripe(key)
}

function siteUrl(): string {
  const url = process.env.SITE_URL
  if (!url) throw new ConvexError({ code: "SITE_URL_MISSING" })
  return url.replace(/\/$/, "")
}

function periodEnd(subscription: Stripe.Subscription): number {
  const item = subscription.items?.data?.[0] as
    | { current_period_end?: number }
    | undefined
  const legacy = (subscription as unknown as { current_period_end?: number })
    .current_period_end
  const seconds = item?.current_period_end ?? legacy ?? Math.floor(Date.now() / 1000)
  return seconds * 1000
}

/** Starts a premium subscription checkout (embedded, no redirect). */
export const createSubscriptionCheckout = action({
  args: { plan: v.string() },
  handler: async (ctx, args): Promise<{ clientSecret: string }> => {
    const userId = await getAuthUserId(ctx)
    if (!userId) throw new ConvexError({ code: "UNAUTHENTICATED" })
    if (!isPremiumPlan(args.plan)) throw new ConvexError({ code: "INVALID_PLAN" })

    const plan = PREMIUM_PLANS[args.plan]
    const contact = await ctx.runQuery(internal.premium.userContact, { userId })
    const email = contact.email ?? undefined
    const existing = await ctx.runQuery(internal.premium.customerForUser, { userId })
    const stripe = stripeClient()

    const session = await stripe.checkout.sessions.create({
      ui_mode: "embedded_page",
      redirect_on_completion: "never",
      mode: "subscription",
      client_reference_id: userId,
      customer: existing.customerId ?? undefined,
      customer_email: existing.customerId ? undefined : email,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: plan.currency,
            unit_amount: toUnitAmount(plan.price, plan.currency),
            recurring: { interval: plan.interval },
            product_data: {
              name: "HORIZON Cahier Premium",
              description:
                plan.interval === "year"
                  ? "Historique Cahier sur 2 ans, facturé chaque année"
                  : "Historique Cahier sur 2 ans, facturé chaque mois",
            },
          },
        },
      ],
      subscription_data: {
        metadata: { userId, plan: plan.id, product: "cahier_premium" },
      },
      metadata: { userId, plan: plan.id, product: "cahier_premium" },
    })

    if (!session.client_secret) throw new ConvexError({ code: "NO_CLIENT_SECRET" })
    return { clientSecret: session.client_secret }
  },
})

/** Opens the payment customer portal so the user can manage or cancel. */
export const createPortalSession = action({
  args: {},
  handler: async (ctx): Promise<{ url: string }> => {
    const userId = await getAuthUserId(ctx)
    if (!userId) throw new ConvexError({ code: "UNAUTHENTICATED" })
    const existing = await ctx.runQuery(internal.premium.customerForUser, { userId })
    if (!existing.customerId) throw new ConvexError({ code: "NO_CUSTOMER" })
    const stripe = stripeClient()
    const session = await stripe.billingPortal.sessions.create({
      customer: existing.customerId,
      return_url: `${siteUrl()}/cahier`,
    })
    return { url: session.url }
  },
})

/** Signed payment webhook: grants or revokes the premium entitlement. */
export const handleWebhook = internalAction({
  args: {
    payload: v.string(),
    signature: v.string(),
    mode: v.union(v.literal("test"), v.literal("live")),
  },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    const stripe = stripeClient()
    let event: Stripe.Event
    try {
      event = stripe.webhooks.constructEvent(
        args.payload,
        args.signature,
        process.env.STRIPE_WEBHOOK_SECRET ?? "",
      )
    } catch {
      return { success: false }
    }

    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session
        if (session.mode !== "subscription" || !session.subscription) break
        const subscriptionId =
          typeof session.subscription === "string"
            ? session.subscription
            : session.subscription.id
        const subscription = await stripe.subscriptions.retrieve(subscriptionId)
        await saveSubscription(ctx, subscription, args.mode)
        break
      }
      case "customer.subscription.created":
      case "customer.subscription.updated": {
        const subscription = event.data.object as Stripe.Subscription
        await saveSubscription(ctx, subscription, args.mode)
        break
      }
      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription
        await ctx.runMutation(internal.premium.cancel, {
          stripeSubscriptionId: subscription.id,
          status: subscription.status,
          currentPeriodEnd: periodEnd(subscription),
        })
        break
      }
      default:
        break
    }

    return { success: true }
  },
})

async function saveSubscription(
  ctx: ActionCtx,
  subscription: Stripe.Subscription,
  mode: "test" | "live",
) {
  const customerId =
    typeof subscription.customer === "string"
      ? subscription.customer
      : subscription.customer.id
  const userId = subscription.metadata?.userId
  if (!userId) return
  const plan = subscription.metadata?.plan ?? "monthly"
  await ctx.runMutation(internal.premium.save, {
    userId: userId as Id<"users">,
    stripeCustomerId: customerId,
    stripeSubscriptionId: subscription.id,
    plan,
    status: subscription.status,
    currentPeriodEnd: periodEnd(subscription),
    mode,
  })
}
