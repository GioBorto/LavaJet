// Creates the washer's account. Reads OPERATOR_EMAIL and OPERATOR_PASSWORD; prints neither.
import { betterAuth } from "better-auth";
import { prisma } from "../src/db.js";
import { authOptions } from "../src/lib/auth.js";

const { OPERATOR_EMAIL: email, OPERATOR_PASSWORD: password } = process.env;

try {
  if (!email || !password) throw new Error("Set OPERATOR_EMAIL and OPERATOR_PASSWORD (12 characters or more).");
  const setup = betterAuth({
    ...authOptions,
    emailAndPassword: { ...authOptions.emailAndPassword, disableSignUp: false, autoSignIn: false },
  });
  await setup.api.signUpEmail({ body: { email, password, name: "Lavador" } });
  console.log("Operator account created.");
} catch (error) {
  console.error("Operator account was not created:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
