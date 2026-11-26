"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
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

  return <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
    <div className="w-full max-w-md rounded-xl border border-border bg-white p-7 shadow-sm sm:p-8">
      <div className="mb-8 text-center">
        <h1 className="text-3xl font-semibold tracking-tight text-slate-950">MedSync</h1>
        <p className="mt-2 text-sm text-muted-foreground">Create an account for health center access</p>
      </div>
      <h2 className="mb-2 text-xl font-semibold text-slate-900">Request access</h2>
      <p className="mb-6 text-sm leading-6 text-muted-foreground">Your account will not have inventory access until an administrator assigns a role.</p>
      <form onSubmit={handleSignUp} className="space-y-4">
        <label className="grid gap-1.5 text-sm font-medium text-slate-800">Full name
          <input required minLength={1} maxLength={150} autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-ring" placeholder="Your full name" />
        </label>
        <label className="grid gap-1.5 text-sm font-medium text-slate-800">Email address
          <input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-ring" placeholder="name@example.com" />
        </label>
        <label className="grid gap-1.5 text-sm font-medium text-slate-800">Password
          <input required type="password" minLength={8} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-ring" placeholder="At least 8 characters" />
        </label>
        {error && <p role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-900">{error}</p>}
        {confirmation && <p role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{confirmation}</p>}
        <button type="submit" disabled={busy} className="h-11 w-full rounded-lg bg-primary px-4 font-semibold text-primary-foreground hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60">{busy ? "Creating account…" : "Create account"}</button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">Already have an account? <Link href="/login" className="font-semibold text-teal-800 underline-offset-4 hover:underline">Sign in</Link></p>
    </div>
  </main>;
}
