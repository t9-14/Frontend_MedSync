export function ProtectedRouteFallback({ label }: { label: string }) {
  return (
    <main aria-busy="true" className="flex min-h-screen items-center justify-center bg-background px-4 text-slate-900">
      <p role="status" className="rounded-lg border border-border bg-white px-5 py-4 text-sm text-muted-foreground">
        Checking your session and loading {label}…
      </p>
    </main>
  );
}
