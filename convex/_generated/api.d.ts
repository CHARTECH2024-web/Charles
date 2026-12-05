/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as HorizonPassword from "../HorizonPassword.js";
import type * as HorizonPhone from "../HorizonPhone.js";
import type * as MacalyGoogle from "../MacalyGoogle.js";
import type * as ResendOTP from "../ResendOTP.js";
import type * as admin from "../admin.js";
import type * as appFiles from "../appFiles.js";
import type * as assistant from "../assistant.js";
import type * as auth from "../auth.js";
import type * as authUsers from "../authUsers.js";
import type * as billing from "../billing.js";
import type * as cahier from "../cahier.js";
import type * as cahier_plus from "../cahier_plus.js";
import type * as connections from "../connections.js";
import type * as googleAuth from "../googleAuth.js";
import type * as http from "../http.js";
import type * as macaly from "../macaly.js";
import type * as messages from "../messages.js";
import type * as notifications from "../notifications.js";
import type * as passwordCrypto from "../passwordCrypto.js";
import type * as passwords from "../passwords.js";
import type * as phoneAuth from "../phoneAuth.js";
import type * as posts from "../posts.js";
import type * as premium from "../premium.js";
import type * as premiumPlans from "../premiumPlans.js";
import type * as profiles from "../profiles.js";
import type * as stripe from "../stripe.js";
import type * as uploads from "../uploads.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  HorizonPassword: typeof HorizonPassword;
  HorizonPhone: typeof HorizonPhone;
  MacalyGoogle: typeof MacalyGoogle;
  ResendOTP: typeof ResendOTP;
  admin: typeof admin;
  appFiles: typeof appFiles;
  assistant: typeof assistant;
  auth: typeof auth;
  authUsers: typeof authUsers;
  billing: typeof billing;
  cahier: typeof cahier;
  cahier_plus: typeof cahier_plus;
  connections: typeof connections;
  googleAuth: typeof googleAuth;
  http: typeof http;
  macaly: typeof macaly;
  messages: typeof messages;
  notifications: typeof notifications;
  passwordCrypto: typeof passwordCrypto;
  passwords: typeof passwords;
  phoneAuth: typeof phoneAuth;
  posts: typeof posts;
  premium: typeof premium;
  premiumPlans: typeof premiumPlans;
  profiles: typeof profiles;
  stripe: typeof stripe;
  uploads: typeof uploads;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
