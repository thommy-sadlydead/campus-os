"use server";

import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { createSession, destroySession, hashPassword, verifyPassword } from "@/lib/auth";
import { loginSchema, openRegisterSchema, registerSchema } from "@/lib/account-forms";
import { inviteCodeMatches, inviteCodeRequired, isSignupOpen } from "@/lib/signup";
import { newPasswordProblem } from "@/lib/password-rules";
import { paymentsEnabled } from "@/lib/billing-server";
import { trialEndFrom } from "@/lib/billing";
import { safeNextPath } from "@/lib/oauth/oauth";
import { findUserByEmail } from "@/lib/user-lookup";
import {
  RATE_LIMITS,
  claimRateLimit,
  clearRateLimit,
  clientIp,
  consumeRateLimit,
  releaseRateLimit,
} from "@/lib/rate-limit";

// `email` is echoed back so the form can keep it filled in: React 19 resets
// a form after its action runs, including when the action returns an error.
export type AuthActionState = { error?: string; email?: string } | undefined;

const TOO_MANY_LOGINS = "Too many failed attempts. Wait 15 minutes and try again.";

export async function loginAction(_prev: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const email = String(formData.get("email") ?? "").trim();
  const parsed = loginSchema.safeParse({ email, password: formData.get("password") });
  if (!parsed.success) {
    return { error: "Enter a valid email and password.", email };
  }

  const emailKey = `login-email:${parsed.data.email.toLowerCase()}`;
  const ipKey = `login-ip:${await clientIp()}`;
  // Both places are taken before the password is checked, and given back
  // when the attempt turns out not to be a wrong guess.
  const ipClaim = await claimRateLimit(ipKey, RATE_LIMITS.loginIp);
  if (!ipClaim) return { error: TOO_MANY_LOGINS, email };
  if (!(await claimRateLimit(emailKey, RATE_LIMITS.loginEmail))) {
    await releaseRateLimit(ipClaim);
    return { error: TOO_MANY_LOGINS, email };
  }

  const user = await findUserByEmail(parsed.data.email);
  if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    return { error: "Incorrect email or password.", email };
  }

  await Promise.all([clearRateLimit(emailKey), releaseRateLimit(ipClaim)]);
  await createSession(user.id);
  redirect(safeNextPath(String(formData.get("next") ?? "")) ?? "/dashboard");
}

export async function registerAction(_prev: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const email = String(formData.get("email") ?? "").trim();
  if (!isSignupOpen()) {
    return { error: "Sign-ups are closed right now.", email };
  }

  if (!(await consumeRateLimit(`register-ip:${await clientIp()}`, RATE_LIMITS.register))) {
    return { error: "Too many sign-up attempts. Try again in an hour.", email };
  }

  const fields = {
    email,
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
    inviteCode: formData.get("inviteCode"),
  };
  const inviteOnly = inviteCodeRequired();
  const parsed = inviteOnly ? registerSchema.safeParse(fields) : openRegisterSchema.safeParse(fields);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again.", email };
  }

  const passwordProblem = newPasswordProblem(parsed.data.password, parsed.data.email);
  if (passwordProblem) return { error: passwordProblem, email };

  // Checked before looking the email up, so someone without a valid code
  // can't use this form to find out which addresses already have accounts.
  if (inviteOnly && !inviteCodeMatches(String(fields.inviteCode ?? ""))) {
    return { error: "That invite code isn't right.", email };
  }

  if (await findUserByEmail(parsed.data.email)) {
    return { error: "An account with that email already exists.", email };
  }

  const passwordHash = await hashPassword(parsed.data.password);
  const user = await prisma.user.create({
    data: { email: parsed.data.email, passwordHash, trialEndsAt: paymentsEnabled() ? trialEndFrom(new Date()) : null },
  });

  await createSession(user.id);
  // A new account picks its features first (src/app/welcome), unless it's
  // signing up on the way somewhere (connecting ChatGPT): Today asks later.
  redirect(safeNextPath(String(formData.get("next") ?? "")) ?? "/welcome?new=1");
}

export async function logoutAction(): Promise<void> {
  await destroySession();
  redirect("/login");
}
