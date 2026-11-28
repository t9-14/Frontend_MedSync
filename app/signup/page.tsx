"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AuthShell } from "@/components/auth-shell";
import { createClient } from "@/lib/supabase/client";

export default function SignUpPage() {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSignUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setConfirmation("");
    setBusy(true);
    const supabase = createClient();

    try {
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: { data: { full_name: fullName.trim() }, emailRedirectTo: `${window.location.origin}/dashboard` },
      });

      if (signUpError) {
        setError(signUpError.message);
        return;
      }

      if (data.session) {
        const { error: profileError } = await supabase.rpc("update_my_profile", { p_full_name: fullName.trim() });
        await supabase.auth.signOut();
        if (profileError) {
          setError("The account was created, but its display name could not be saved. Ask the administrator to review the profile.");
          return;
        }
      }
      setConfirmation(data.session
        ? "Account created. A system administrator must assign your health center and role before you can use MedSync."
        : "Check your email to confirm the account. After that, ask a system administrator to assign your health center and role.");
      setFullName("");
      setEmail("");
      setPassword("");
    } catch {
      setError("Unable to create the account. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return <AuthShell>
    <div className="mb-7">
      <h1 className="text-2xl font-semibold tracking-tight text-slate-950 sm:text-[1.75rem]">Request access</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">An administrator assigns your health center and role before you can use MedSync.</p>
    </div>
    <form onSubmit={handleSignUp} className="space-y-4">
      <label className="grid gap-1.5 text-sm font-medium text-slate-800">Full name
        <input required minLength={1} maxLength={150} autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-slate-900 outline-none transition-shadow placeholder:text-slate-500 focus-visible:ring-2 focus-visible:ring-ring" placeholder="Your full name" />
      </label>
      <label className="grid gap-1.5 text-sm font-medium text-slate-800">Email address
        <input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-slate-900 outline-none transition-shadow placeholder:text-slate-500 focus-visible:ring-2 focus-visible:ring-ring" placeholder="name@example.com" />
      </label>
      <label className="grid gap-1.5 text-sm font-medium text-slate-800">Password
        <input required type="password" minLength={8} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-slate-900 outline-none transition-shadow placeholder:text-slate-500 focus-visible:ring-2 focus-visible:ring-ring" placeholder="At least 8 characters" />
      </label>
      {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-900">{error}</p>}
      {confirmation && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-900">{confirmation}</p>}
      <button type="submit" disabled={busy} className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60">{busy ? "Creating account…" : "Create account"}</button>
    </form>
    <p className="mt-7 text-center text-sm text-muted-foreground">Already have an account? <Link href="/login" className="font-semibold text-primary underline-offset-4 hover:text-primary-hover hover:underline">Sign in</Link></p>
  </AuthShell>;
}
