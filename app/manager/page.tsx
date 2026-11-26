import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { MedSyncWorkspace, type WorkspaceCenter } from "@/components/medsync-workspace";
import { ProtectedRouteFallback } from "@/components/protected-route-fallback";

export const instant = false;

export default function ManagerPage() {
  return <Suspense fallback={<ProtectedRouteFallback label="the center manager dashboard" />}><ManagerPageRequest /></Suspense>;
}

async function ManagerPageRequest() {
  await connection();
  const supabase = await createClient();

  // Verify authenticated user.
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login");
  }

  // Verify active account.
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("full_name, account_status")
    .eq("user_id", user.id)
    .maybeSingle();

  if (profileError || profile?.account_status !== "active") {
    redirect("/unauthorized");
  }

  // Verify active manager memberships.
  const { data: memberships, error: membershipError } =
    await supabase
      .from("center_memberships")
      .select(`
        center_id,
        role,
        health_centers!inner(
          name,
          barangay,
          status
        )
      `)
      .eq("user_id", user.id)
      .eq("role", "manager")
      .eq("status", "active")
      .eq("health_centers.status", "active");

  if (membershipError) {
    throw new Error("Unable to verify manager permissions.");
  }

  if (!memberships || memberships.length === 0) {
    redirect("/unauthorized");
  }

  const assignedCenters = memberships.map((membership) => {
    const center = membership.health_centers as unknown as { name: string; barangay: string };
    return { id: membership.center_id, name: center.name, barangay: center.barangay } satisfies WorkspaceCenter;
  });
  const initialDay = new Date().toISOString().slice(0, 10);
  return <MedSyncWorkspace role="center_manager" userId={user.id} fullName={profile.full_name} email={user.email ?? ""} initialCenters={assignedCenters} initialDay={initialDay} />;
}
