import Image from "next/image";
import type { ReactNode } from "react";
import { ShieldCheck } from "lucide-react";

export function AuthShell({ children, networkBackground = false, prominentBranding = false }: { children: ReactNode; networkBackground?: boolean; prominentBranding?: boolean }) {
  return (
    <main className="min-h-screen bg-background lg:grid lg:grid-cols-[minmax(19rem,0.9fr)_minmax(31rem,1.1fr)]">
      <aside className="relative hidden min-h-screen flex-col justify-between bg-sidebar px-10 py-10 text-sidebar-foreground lg:flex xl:px-16">
        <div className={`flex items-center ${prominentBranding ? "gap-6 lg:mt-12" : "gap-4"}`}>
          <Image
            src="/medsync-logo.png"
            alt=""
            width={prominentBranding ? 180 : 72}
            height={prominentBranding ? 180 : 72}
            priority
            className={`${prominentBranding ? "size-[6.5rem] xl:size-[11.25rem]" : "size-[4.5rem] rounded-2xl shadow-md"} shrink-0 object-contain`}
          />
          <div>
            <p className={`${prominentBranding ? "text-[2.25rem] xl:text-[2.5rem]" : "text-xl"} font-bold tracking-tight text-white`}>MedSync</p>
            <p className={`mt-0.5 ${prominentBranding ? "text-base" : "text-sm"} font-medium text-slate-300`}>Health center network</p>
          </div>
        </div>

        <div className="max-w-lg pb-8">
          <div aria-hidden="true" className="mb-6 h-1 w-12 rounded-full bg-brand-cyan" />
          <h2 className="text-4xl font-semibold leading-[1.12] tracking-tight text-white xl:text-[2.75rem]">
            Medicine access, managed together.
          </h2>
          <p className="mt-5 max-w-md text-base leading-7 text-slate-300">
            Keep health center stock, batch expirations, and redistribution work in one place.
          </p>
        </div>

        <div className="flex items-center gap-2.5 border-t border-sidebar-border pt-5 text-sm text-slate-300">
          <ShieldCheck aria-hidden="true" className="size-4 text-sidebar-primary" />
          Authorized health center personnel
        </div>
      </aside>

      <section className={`flex min-h-screen flex-col justify-center px-4 py-8 sm:px-8 lg:px-12 ${networkBackground ? "auth-login-art" : ""}`}>
        <div className="mx-auto w-full max-w-[460px]">
          <div className={`mb-7 flex items-center lg:hidden ${prominentBranding ? "gap-4" : "gap-3"}`}>
            <Image
              src="/medsync-logo.png"
              alt=""
              width={prominentBranding ? 188 : 72}
              height={prominentBranding ? 188 : 72}
              priority
              className={`${prominentBranding ? "size-[5.5rem]" : "size-[4.5rem] rounded-2xl shadow-md"} shrink-0 object-contain`}
            />
            <div>
              <p className={`${prominentBranding ? "text-2xl" : "text-lg"} font-bold tracking-tight text-slate-950`}>MedSync</p>
              <p className="mt-0.5 text-sm font-medium text-slate-600">Health center network</p>
            </div>
          </div>
          <div className="rounded-2xl border border-border bg-white p-6 shadow-[0_12px_36px_-28px_rgba(16,36,60,0.38)] sm:p-9">
            {children}
          </div>
          <p className="mt-6 text-center text-xs text-muted-foreground">
            Medicine inventory and redistribution across barangay health centers
          </p>
        </div>
      </section>
    </main>
  );
}
