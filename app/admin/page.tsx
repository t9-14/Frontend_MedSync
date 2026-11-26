import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { MedSyncWorkspace } from "@/components/medsync-workspace";
import { ProtectedRouteFallback } from "@/components/protected-route-fallback";

export const instant = false;

export default function AdminPage() {
  return <Suspense fallback={<ProtectedRouteFallback label="the administrator dashboard" />}><AdminPageRequest /></Suspense>;
}

async function AdminPageRequest() {
  await connection();
  const supabase = await createClient();

  // Verify the authenticated identity with Supabase Auth.
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login");
  }

  // Check whether this user has an active profile.
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("full_name, account_status")
    .eq("user_id", user.id)
    .single();

  if (profileError || profile?.account_status !== "active") {
    redirect("/login");
  }

  // Verify the System Administrator assignment.
  const { data: administrator, error: adminError } = await supabase
    .from("system_administrators")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (adminError) {
  throw new Error("Unable to verify administrator permissions.");
  }

  if (!administrator) {
    redirect("/unauthorized");
  }

  const initialDay = new Date().toISOString().slice(0, 10);
  return <MedSyncWorkspace role="system_administrator" userId={user.id} fullName={profile.full_name} email={user.email ?? ""} initialDay={initialDay} />;
}
