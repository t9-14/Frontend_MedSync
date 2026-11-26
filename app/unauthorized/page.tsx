import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { LogoutButton } from "@/components/logout-button";
import { ProtectedRouteFallback } from "@/components/protected-route-fallback";

export const instant = false;

export default function UnauthorizedPage() {
  return <Suspense fallback={<ProtectedRouteFallback label="your account permissions" />}><UnauthorizedRequest /></Suspense>;
}

async function UnauthorizedRequest() {
  await connection();
  const supabase = await createClient();

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    redirect("/login");
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10 font-sans text-slate-950">
      <div className="w-full max-w-md rounded-xl border border-border bg-white p-8 text-center shadow-sm">

        <p className="mb-4 text-sm font-semibold text-primary">
          MedSync
        </p>

        <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-amber-500/10 text-3xl text-amber-400">
          !
        </div>

        <h1 className="text-2xl font-bold">
          Access Restricted
        </h1>

        <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
          Your account does not currently have an active
          role or permission to access the requested dashboard.
        </p>

        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          Please contact your MedSync System Administrator
          for assistance.
        </p>

        <div className="mt-8">
          <LogoutButton />
        </div>

      </div>
    </main>
  );
}
