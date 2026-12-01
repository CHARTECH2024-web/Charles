import { convexAuth } from "@convex-dev/auth/server"
import { ResendOTP } from "./ResendOTP"
import { MacalyGoogle } from "./MacalyGoogle"
import { HorizonPassword } from "./HorizonPassword"
import { HorizonPhone } from "./HorizonPhone"
import { createProviderUser } from "./authUsers"

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [ResendOTP, MacalyGoogle, HorizonPassword, HorizonPhone],
  callbacks: { createOrUpdateUser: createProviderUser },
  // Explicit finite session length (30 days maximum).
  session: { totalDurationMs: 1000 * 60 * 60 * 24 * 30 },
})
