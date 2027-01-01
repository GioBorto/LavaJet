import { betterAuth, type BetterAuthOptions } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { prisma } from "../db";

export const authOptions = {
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  // Nobody can sign up on the site: `pnpm operator:create` makes the washer's account.
  emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12 },
  rateLimit: { storage: "database" },
  // Vercel sets both headers itself, so a visitor cannot forge them there.
  advanced: { ipAddress: { ipAddressHeaders: ["x-real-ip", "x-forwarded-for"] } },
} satisfies BetterAuthOptions;

// tanstackStartCookies must stay the last plugin.
export const auth = betterAuth({ ...authOptions, plugins: [tanstackStartCookies()] });
