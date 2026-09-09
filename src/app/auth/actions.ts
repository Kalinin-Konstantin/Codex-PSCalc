"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createClient } from "../../lib/supabase/server";
import { getCurrentProfile, isApprovedAdmin } from "../../lib/auth/session";
import { sendApprovalEmail } from "../../lib/email/approval-email";
import { isSupabaseConfigured } from "../../lib/supabase/env";

function field(formData: FormData, name: string) {
  return String(formData.get(name) ?? "").trim();
}

function rawField(formData: FormData, name: string) {
  return String(formData.get(name) ?? "");
}

async function getPasswordRecoveryRedirectUrl() {
  const configuredUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_BASE_URL;
  if (configuredUrl) {
    return new URL("/auth/callback", configuredUrl).toString();
  }

  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") || requestHeaders.get("host");
  const protocol = requestHeaders.get("x-forwarded-proto") || (host?.startsWith("localhost") ? "http" : "https");
  const origin = host ? `${protocol}://${host}` : "https://calc.pimseller.ru";

  return new URL("/auth/callback", origin).toString();
}

export async function signInAction(formData: FormData) {
  if (!isSupabaseConfigured()) redirect("/?auth=supabase_not_configured");

  const email = field(formData, "email").toLowerCase();
  const password = field(formData, "password");

  if (!email || !password) {
    redirect("/?auth=missing_credentials");
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    redirect("/?auth=signin_error");
  }

  redirect("/");
}

export async function registerAction(formData: FormData) {
  if (!isSupabaseConfigured()) redirect("/?auth=supabase_not_configured");

  const email = field(formData, "email").toLowerCase();
  const password = field(formData, "password");

  if (!email || password.length < 8) {
    redirect("/?auth=registration_invalid");
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({ email, password });

  if (error) {
    redirect("/?auth=registration_error");
  }

  redirect("/?auth=registered");
}

export async function requestPasswordResetAction(formData: FormData) {
  if (!isSupabaseConfigured()) redirect("/forgot-password?status=supabase_not_configured");

  const email = field(formData, "email").toLowerCase();
  if (!email || !email.includes("@")) {
    redirect("/forgot-password?status=invalid_email");
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: await getPasswordRecoveryRedirectUrl()
  });

  if (error) {
    console.error("Password recovery email request failed:", error.message);
    redirect("/forgot-password?status=request_error");
  }

  redirect("/forgot-password?status=sent");
}

export async function updatePasswordAction(formData: FormData) {
  if (!isSupabaseConfigured()) redirect("/account/update-password?status=supabase_not_configured");

  const password = rawField(formData, "password");
  const passwordConfirmation = rawField(formData, "passwordConfirmation");

  if (password.length < 8) {
    redirect("/account/update-password?status=password_too_short");
  }

  if (password !== passwordConfirmation) {
    redirect("/account/update-password?status=password_mismatch");
  }

  const supabase = await createClient();
  const { data: userData, error: userError } = await supabase.auth.getUser();

  if (userError || !userData.user) {
    redirect("/account/update-password?status=missing_session");
  }

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    console.error("Password update failed:", error.message);
    redirect("/account/update-password?status=update_error");
  }

  await supabase.auth.signOut({ scope: "local" });
  redirect("/?auth=password_updated");
}

export async function signOutAction() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}

export async function approveUserAction(formData: FormData) {
  const { supabase, profile } = await getCurrentProfile();
  if (!isApprovedAdmin(profile)) redirect("/");

  const userId = field(formData, "userId");
  if (!userId) redirect("/admin");

  const { data: targetProfile } = await supabase
    .from("profiles")
    .select("email,status")
    .eq("id", userId)
    .maybeSingle();

  const { error } = await supabase
    .from("profiles")
    .update({
      status: "approved",
      approved_at: new Date().toISOString(),
      approved_by: profile.id
    })
    .eq("id", userId);

  if (!error && targetProfile?.email && targetProfile.status !== "approved") {
    await sendApprovalEmail(String(targetProfile.email));
  }

  redirect("/admin");
}

export async function blockUserAction(formData: FormData) {
  const { supabase, profile } = await getCurrentProfile();
  if (!isApprovedAdmin(profile)) redirect("/");

  const userId = field(formData, "userId");
  if (!userId || userId === profile.id) redirect("/admin");

  await supabase
    .from("profiles")
    .update({
      status: "blocked"
    })
    .eq("id", userId);

  redirect("/admin");
}
