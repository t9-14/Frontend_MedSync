import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { ProtectedRouteFallback } from "@/components/protected-route-fallback";

export const instant = false;

export default function DashboardPage() {
  return <Suspense fallback={<ProtectedRouteFallback label="your MedSync workspace" />}><DashboardRequest /></Suspense>;
}

async function DashboardRequest() {
  await connection();
  const supabase = await createClient();

  // Verify the current authenticated user.
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login");
  }

  // Ensure the user has an active profile.
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("account_status")
    .eq("user_id", user.id)
    .maybeSingle();

  if (profileError || profile?.account_status !== "active") {
    redirect("/unauthorized");
  }

  // System Administrators have priority.
  const { data: administrator, error: adminError } = await supabase
    .from("system_administrators")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (adminError) {
    throw new Error("Unable to verify administrator role.");
  }

  if (administrator) {
    redirect("/admin");
  }

  // Check active health center membership.
  const { data: memberships, error: membershipError } = await supabase
    .from("center_memberships")
    .select("role, health_centers!inner(status)")
    .eq("user_id", user.id)
    .eq("status", "active")
    .eq("health_centers.status", "active");

  if (membershipError) {
    throw new Error("Unable to verify health center membership.");
  }

  // Manager takes priority if a user has multiple center roles.
  if (memberships?.some((membership) => membership.role === "manager")) {
    redirect("/manager");
  }

  if (memberships?.some((membership) => membership.role === "staff")) {
    redirect("/staff");
  }

  // Authenticated user without an assigned role.
  redirect("/unauthorized");
  return null;
}
