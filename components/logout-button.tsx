"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";

export function LogoutButton() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [supabase] = useState(() => createClient());

  async function handleLogout() {
    setLoading(true);
    setError("");

    const { error } = await supabase.auth.signOut();

    if (error) {
      setLoading(false);
      setError("Unable to sign out. Please try again.");
      return;
    }

    router.replace("/login");
    router.refresh();
  }

  return <div className="flex items-center gap-2">
    {error && <span role="alert" className="hidden text-xs text-rose-700 sm:inline">{error}</span>}
    <Button type="button" variant="outline" disabled={loading} onClick={handleLogout} className="h-9 border-slate-300 bg-white px-3 text-slate-800 hover:bg-slate-100">
      {loading ? "Signing out…" : "Sign out"}
    </Button>
  </div>;
}
