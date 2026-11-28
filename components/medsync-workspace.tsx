"use client";

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import Image from "next/image";
import {
  Activity, ArrowDown, ArrowDownLeft, ArrowLeftRight, ArrowRightLeft, ArrowUp, Boxes, Building2,
  CalendarDays, ChevronLeft, ChevronRight, ClipboardList, HeartPulse, LayoutDashboard,
  Menu, PackagePlus, Pill, Search, ShieldCheck, Users, X,
} from "lucide-react";
import { LogoutButton } from "@/components/logout-button";
import { apiPatch, apiPost, apiRequest } from "@/lib/api";

export type WorkspaceRole = "system_administrator" | "center_manager" | "inventory_staff";
export type WorkspaceCenter = { id: string; name: string; barangay: string };

type Center = WorkspaceCenter & { contact_number?: string | null; status: string; created_at?: string };
type Profile = { user_id: string; full_name: string; account_status: string; created_at?: string };
type Medicine = { id: string; generic_name: string; strength: string; dosage_form: string; category: string; unit: string; status: string };
type Batch = {
  id: string; medicine_id: string; lot_number: string; expiration_date: string; status: string;
  medicine?: Medicine | Medicine[];
};
type Stock = {
  id: string; center_id: string; batch_id: string; quantity: number; updated_at: string;
  center?: Center | Center[];
  batch?: (Batch & { medicine?: Medicine | Medicine[] }) | Array<Batch & { medicine?: Medicine | Medicine[] }>;
};
type Transaction = {
  id: string; center_id: string; batch_id: string; transaction_type: string; quantity: number;
  note: string | null; created_by: string; created_at: string;
  batch?: (Batch & { medicine?: Medicine | Medicine[] }) | Array<Batch & { medicine?: Medicine | Medicine[] }>;
};
type Membership = {
  id: string; user_id: string; center_id: string; role: "manager" | "staff"; status: string;
  profile?: Profile | Profile[]; center?: Center | Center[];
};
type RequestItem = { id: string; batch_id: string; quantity: number; batch?: Batch | Batch[] };
type RequestStock = { batch_id: string; quantity: number };
type Redistribution = {
  id: string; source_center_id: string; destination_center_id: string; requester_user_id: string;
  status: string; note: string | null; created_at: string; reviewed_at: string | null;
  source?: Center | Center[]; destination?: Center | Center[]; items?: RequestItem[];
};

type SectionId = "overview" | "centers" | "users" | "medicines" | "inventory" | "team" | "transactions" | "redistribution" | "activity" | "requests";
type NavItem = { id: SectionId; label: string; icon: typeof LayoutDashboard };
type TableColumn<T> = { label: string; value: (row: T) => ReactNode; sort?: (row: T) => string | number };

const roleTitle: Record<WorkspaceRole, string> = {
  system_administrator: "System administrator",
  center_manager: "Center manager",
  inventory_staff: "Inventory staff",
};

const sectionTitles: Record<SectionId, string> = {
  overview: "Overview", centers: "Health centers", users: "User access", medicines: "Medicine catalog",
  inventory: "Medicine inventory", team: "Center staff", transactions: "Stock transactions",
  redistribution: "Redistribution", activity: "Network activity", requests: "Redistribution requests",
};

const navByRole: Record<WorkspaceRole, NavItem[]> = {
  system_administrator: [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "centers", label: "Health centers", icon: Building2 },
    { id: "users", label: "User access", icon: Users },
    { id: "medicines", label: "Medicine catalog", icon: Pill },
    { id: "activity", label: "Network activity", icon: Activity },
  ],
  center_manager: [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "inventory", label: "Medicine inventory", icon: Boxes },
    { id: "transactions", label: "Stock transactions", icon: ArrowDownLeft },
    { id: "team", label: "Center staff", icon: Users },
    { id: "redistribution", label: "Redistribution", icon: ArrowLeftRight },
    { id: "activity", label: "Stock activity", icon: Activity },
  ],
  inventory_staff: [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "inventory", label: "Medicine inventory", icon: Boxes },
    { id: "transactions", label: "Stock transactions", icon: ArrowDownLeft },
    { id: "requests", label: "Redistribution requests", icon: ClipboardList },
  ],
};

function one<T>(value: T | T[] | null | undefined): T | undefined {
  return Array.isArray(value) ? value[0] : value ?? undefined;
}

function medicineName(batch: Batch | undefined) {
  const medicine = one(batch?.medicine);
  return medicine ? `${medicine.generic_name} ${medicine.strength} · ${medicine.dosage_form}` : "Medicine";
}

function dateLabel(value?: string | null) {
  if (!value) return "—";
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat(undefined, { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" }).format(date);
}

function daysUntil(value: string, currentDay: string) {
  const target = Date.parse(`${value.slice(0, 10)}T00:00:00Z`);
  const today = Date.parse(`${currentDay}T00:00:00Z`);
  if (!Number.isFinite(target) || !Number.isFinite(today)) return Number.POSITIVE_INFINITY;
  return Math.ceil((target - today) / 86400000);
}

function nextDay(currentDay: string) {
  const value = Date.parse(`${currentDay}T00:00:00Z`);
  return Number.isFinite(value) ? new Date(value + 86400000).toISOString().slice(0, 10) : currentDay;
}

function Status({ value }: { value: string }) {
  const semantic = value.toLowerCase();
  const label: Record<string, string> = { manager: "Center manager", staff: "Inventory staff", system_administrator: "System administrator", center_manager: "Center manager", inventory_staff: "Inventory staff" };
  const classes = ["active", "approved", "fulfilled", "stock_in", "transfer_in"].includes(semantic)
    ? "bg-emerald-50 text-emerald-800"
    : ["pending", "quarantined"].includes(semantic)
      ? "bg-amber-50 text-amber-900"
      : ["rejected", "cancelled", "inactive", "suspended", "disposed"].includes(semantic)
        ? "bg-rose-50 text-rose-800"
        : ["manager", "staff", "system_administrator", "center_manager", "inventory_staff"].includes(semantic)
          ? "bg-blue-50 text-blue-800"
        : "bg-slate-100 text-slate-700";
  return <span className={`inline-flex rounded-md px-2 py-1 text-xs font-semibold capitalize ${classes}`}>{label[semantic] ?? value.replaceAll("_", " ")}</span>;
}

function DataTable<T extends { id: string }>({
  columns, rows, searchText, emptyText, pageSize = 8, loading = false, error = false,
}: {
  columns: TableColumn<T>[]; rows: T[]; searchText: (row: T) => string; emptyText: string; pageSize?: number; loading?: boolean; error?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ index: number; descending: boolean } | null>(null);
  const [page, setPage] = useState(0);
  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    const matching = term ? rows.filter((row) => searchText(row).toLocaleLowerCase().includes(term)) : rows;
    if (sort === null) return matching;
    const col = columns[sort.index];
    return [...matching].sort((a, b) => {
      const av = col.sort?.(a) ?? "";
      const bv = col.sort?.(b) ?? "";
      const result = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv));
      return sort.descending ? -result : result;
    });
  }, [columns, query, rows, searchText, sort]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const visible = filtered.slice(safePage * pageSize, (safePage + 1) * pageSize);

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-col gap-3 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <p aria-live="polite" className="text-sm text-muted-foreground">{loading ? "Loading records…" : error ? "Records unavailable" : `${filtered.length} ${filtered.length === 1 ? "record" : "records"}`}</p>
        <label className="relative block w-full sm:max-w-xs">
          <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <span className="sr-only">Search this table</span>
          <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} placeholder="Search records" className="h-9 w-full rounded-lg border border-input bg-white pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
            <tr>{columns.map((column, index) => <th className="px-4 py-3" key={column.label} scope="col">
              <button className="inline-flex items-center gap-1 text-left hover:text-primary focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" type="button" onClick={() => setSort((current) => current?.index === index ? { index, descending: !current.descending } : { index, descending: false })}>
                {column.label}{sort?.index === index ? sort.descending ? <ArrowDown aria-label="Sorted descending" className="size-3.5" /> : <ArrowUp aria-label="Sorted ascending" className="size-3.5" /> : null}
              </button>
            </th>)}</tr>
          </thead>
          <tbody className="divide-y divide-border">
            {loading && <tr><td colSpan={columns.length} className="p-0"><div aria-label="Loading records" className="space-y-3 p-4"><span className="sr-only">Loading records</span>{[0, 1, 2].map((index) => <div className="grid grid-cols-3 gap-4" key={index}><span className="h-4 w-3/4 animate-pulse rounded bg-slate-100" /><span className="h-4 w-1/2 animate-pulse rounded bg-slate-100" /><span className="h-4 w-2/3 animate-pulse rounded bg-slate-100" /></div>)}</div></td></tr>}
            {!loading && visible.map((row) => <tr key={row.id} className="hover:bg-slate-50/70">{columns.map((column) => <td className="px-4 py-3.5 align-middle text-slate-800" key={column.label}>{column.value(row)}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
      {!loading && !error && filtered.length === 0 && <div className="flex flex-col items-center gap-2 px-4 py-6 text-center text-sm text-slate-700">
        <span className="grid size-9 place-items-center rounded-full bg-sky-50 text-primary"><ClipboardList aria-hidden="true" className="size-[18px]" /></span>
        <p>{rows.length === 0 ? emptyText : "No records match your search."}</p>
      </div>}
      {!loading && filtered.length > pageSize && <div className="flex items-center justify-between border-t border-border px-4 py-3 text-sm text-muted-foreground">
        <span>Page {safePage + 1} of {pageCount}</span>
        <div className="flex gap-2">
          <button type="button" disabled={safePage === 0} onClick={() => setPage(safePage - 1)} className="inline-flex h-8 items-center gap-1 rounded-md border border-input px-2.5 text-slate-700 hover:bg-muted disabled:opacity-50"><ChevronLeft className="size-4" />Previous</button>
          <button type="button" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)} className="inline-flex h-8 items-center gap-1 rounded-md border border-input px-2.5 text-slate-700 hover:bg-muted disabled:opacity-50">Next<ChevronRight className="size-4" /></button>
        </div>
      </div>}
    </div>
  );
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="grid gap-1.5 text-sm font-medium text-slate-800">{label}{children}{hint && <span className="text-xs font-normal text-muted-foreground">{hint}</span>}</label>;
}

const controlClass = "h-10 w-full rounded-lg border border-input bg-white px-3 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:bg-muted";
const buttonPrimary = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60";
const buttonSecondary = "inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-input bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Panel({ title, description, children, action }: { title: string; description?: string; children: ReactNode; action?: ReactNode }) {
  return <section className="workspace-panel rounded-xl border border-border bg-card">
    <div className="flex flex-col gap-3 border-b border-border px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between sm:px-5">
      <div><h2 className="text-base font-semibold text-slate-900">{title}</h2>{description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}</div>
      {action}
    </div>
    <div className="p-4 sm:p-5">{children}</div>
  </section>;
}

function NetworkBannerMark() {
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 260 112" className="hidden h-[5.5rem] w-52 shrink-0 sm:block">
    <g fill="none" stroke="#8fcadd" strokeLinecap="round" strokeWidth="1.7">
      <path d="M17 56h45m0 0 25-25m-25 25 25 25m0-50h34m-34 50h34m67-50h28m-28 50h28m0-50 22 19m-22 31 22-19" />
    </g>
    <g fill="#fff" stroke="#8fcadd" strokeWidth="1.7">
      <circle cx="17" cy="56" r="6" /><circle cx="62" cy="56" r="6" />
      <circle cx="87" cy="31" r="5" /><circle cx="87" cy="81" r="5" />
      <circle cx="196" cy="31" r="5" /><circle cx="196" cy="81" r="5" />
      <circle cx="246" cy="56" r="6" />
    </g>
    <rect x="121" y="17" width="54" height="78" rx="17" fill="#fff" stroke="#b4dce8" strokeWidth="1.7" />
    <path d="M148 34v44m-22-22h44" fill="none" stroke="#0b70ad" strokeLinecap="round" strokeWidth="7" />
    <circle cx="148" cy="56" r="31" fill="none" stroke="#c7e8ef" strokeWidth="1.5" />
  </svg>;
}

function PageTitle({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <section className="workspace-heading relative isolate mb-5 overflow-hidden rounded-2xl border border-sky-100 bg-white px-5 py-4 sm:px-6 sm:py-5">
    <div className="relative z-10 grid min-h-[5.5rem] items-center gap-4 xl:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <h1 className="text-[1.55rem] font-semibold tracking-tight text-slate-950 sm:text-[1.75rem]">{title}</h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-5 text-slate-600">{description}</p>
      </div>
      <div className="flex min-w-0 items-center justify-between gap-2 md:justify-end md:gap-3">
        {action}
        <NetworkBannerMark />
      </div>
    </div>
  </section>;
}

type SummaryTone = "blue" | "teal" | "amber";
type SummaryItem = { label: string; value: string | number; detail: string; icon: typeof Building2; tone: SummaryTone };

const summaryIconTone: Record<SummaryTone, string> = {
  blue: "bg-sky-50 text-sky-800 ring-sky-100",
  teal: "bg-teal-50 text-teal-800 ring-teal-100",
  amber: "bg-amber-50 text-amber-900 ring-amber-100",
};

function SummaryStrip({ items }: { items: SummaryItem[] }) {
  return <div className="workspace-summary mb-5 grid grid-cols-1 divide-y divide-border overflow-hidden rounded-xl border border-border bg-white xl:grid-cols-3 xl:divide-x xl:divide-y-0">
    {items.map((item) => {
      const Icon = item.icon;
      return <div className="flex min-w-0 items-start gap-3 px-4 py-3.5" key={item.label}>
        <span className={`mt-0.5 grid size-10 shrink-0 place-items-center rounded-xl ring-1 ${summaryIconTone[item.tone]}`}><Icon aria-hidden="true" className="size-[18px]" /></span>
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-600">{item.label}</p>
          <p className="mt-1 text-[1.65rem] font-semibold leading-none tabular-nums tracking-tight text-slate-950">{item.value}</p>
          <p className="mt-1.5 text-xs leading-4 text-slate-600">{item.detail}</p>
        </div>
      </div>;
    })}
  </div>;
}

function EmptyMessage({ children }: { children: ReactNode }) {
  return <div className="flex items-center justify-center gap-3 rounded-lg border border-dashed border-sky-200 bg-sky-50/60 px-4 py-4 text-left text-sm text-slate-700">
    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-white text-primary shadow-sm"><HeartPulse aria-hidden="true" className="size-[18px]" /></span>
    <span>{children}</span>
  </div>;
}

function DataError({ message, inventory }: { message?: string; inventory?: boolean }) {
  if (!message) return null;
  const missingInventorySchema = inventory && message.toLowerCase().includes("database request could not be completed");
  return <div role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
    <p className="font-semibold">Could not load this data</p>
    <p className="mt-1">{message}</p>
    {missingInventorySchema && <p className="mt-2">If the inventory migrations have not been applied, run <code className="rounded bg-amber-100 px-1 py-0.5">20261124000100_inventory_redistribution.sql</code>, then <code className="rounded bg-amber-100 px-1 py-0.5">20261127000100_stock_request_direction.sql</code> in Supabase.</p>}
  </div>;
}

export function MedSyncWorkspace({
  role, userId, fullName, email, initialCenters = [], initialDay,
}: {
  role: WorkspaceRole; userId: string; fullName: string; email: string; initialCenters?: WorkspaceCenter[]; initialDay: string;
}) {
  const nav = navByRole[role];
  const [active, setActive] = useState<SectionId>("overview");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [selectedCenterId, setSelectedCenterId] = useState(initialCenters[0]?.id ?? "");
  const [centers, setCenters] = useState<Center[]>(initialCenters.map((center) => ({ ...center, status: "active" })));
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [stocks, setStocks] = useState<Stock[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [requests, setRequests] = useState<Redistribution[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [pendingAction, setPendingAction] = useState("");
  const [currentDay, setCurrentDay] = useState(initialDay);

  useEffect(() => {
    const updateCurrentDay = () => setCurrentDay(new Date().toISOString().slice(0, 10));
    updateCurrentDay();
    const interval = window.setInterval(updateCurrentDay, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const activeCenter = centers.find((center) => center.id === selectedCenterId) ?? initialCenters.find((center) => center.id === selectedCenterId);
  const allInventoryCenters = role === "system_administrator" ? centers : initialCenters;
  const centerFilter = selectedCenterId ? `?centerId=${encodeURIComponent(selectedCenterId)}` : "";

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setErrors({});
    const load = async <T,>(key: string, path: string, setter: (value: T) => void) => {
      try {
        const value = await apiRequest<T>(path);
        if (alive) setter(value);
      } catch (error) {
        if (alive) setErrors((current) => ({ ...current, [key]: error instanceof Error ? error.message : "Request failed." }));
      }
    };
    const jobs: Promise<void>[] = [
      load<Center[]>("centers", "/health-centers", (value) => setCenters(value)),
      load<Medicine[]>("medicines", "/medicines", setMedicines),
      load<Batch[]>("batches", "/medicine-batches", setBatches),
      load<Stock[]>("stocks", `/inventory-stocks${centerFilter}`, setStocks),
      load<Transaction[]>("transactions", `/stock-transactions${centerFilter}`, setTransactions),
      load<Redistribution[]>("requests", `/redistribution-requests${centerFilter}`, setRequests),
    ];
    if (role !== "inventory_staff") {
      jobs.push(load<Profile[]>("profiles", "/profiles", setProfiles));
      jobs.push(load<Membership[]>("memberships", `/center-memberships${centerFilter}`, setMemberships));
    }
    void Promise.all(jobs).then(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [centerFilter, refreshKey, role, selectedCenterId]);

  async function runAction(label: string, action: () => Promise<unknown>) {
    setPendingAction(label);
    setNotice(null);
    try {
      await action();
      setNotice({ kind: "success", text: `${label} completed.` });
      setRefreshKey((value) => value + 1);
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "The request could not be completed." });
    } finally {
      setPendingAction("");
    }
  }

  function goTo(section: SectionId) {
    setActive(section);
    setMobileOpen(false);
    setNotice(null);
  }

  const title = roleTitle[role];
  const centerLabel = role === "system_administrator"
    ? selectedCenterId ? `${activeCenter?.name ?? "Selected center"} · ${activeCenter?.barangay ?? ""}` : "All health centers"
    : activeCenter ? `${activeCenter.name} · ${activeCenter.barangay}` : "Assigned health center";

  return <div className="min-h-screen bg-background text-foreground">
    {mobileOpen && <button aria-label="Close navigation" onClick={() => setMobileOpen(false)} className="fixed inset-0 z-30 bg-slate-950/45 lg:hidden" />}
    <aside className={`fixed inset-y-0 left-0 z-40 flex flex-col bg-sidebar text-sidebar-foreground transition-[width,transform] duration-200 ${collapsed ? "w-[76px]" : "w-64"} ${mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}>
      <div className={`flex h-[72px] items-center border-b border-sidebar-border ${collapsed ? "justify-center px-3" : "justify-between px-5"}`}>
        <button type="button" aria-label="MedSync overview" onClick={() => goTo("overview")} className="flex items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring">
          <Image src="/medsync-logo.png" alt="" width={44} height={44} priority className="size-11 shrink-0 rounded-xl object-contain" />
          {!collapsed && <span><span className="block text-base font-semibold tracking-tight text-white">MedSync</span><span className="block text-xs text-slate-300">Health center network</span></span>}
        </button>
        <button type="button" className="hidden rounded-md p-1.5 text-slate-400 hover:bg-sidebar-accent hover:text-white lg:inline-flex" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={() => setCollapsed((value) => !value)}>{collapsed ? <ChevronRight className="size-4" /> : <ChevronLeft className="size-4" />}</button>
        <button type="button" className="rounded-md p-1.5 text-slate-400 hover:bg-sidebar-accent hover:text-white lg:hidden" aria-label="Close navigation" onClick={() => setMobileOpen(false)}><X className="size-4" /></button>
      </div>
      {!collapsed && <p className="px-5 pb-2 pt-6 text-xs font-semibold text-sky-200">{title}</p>}
      <nav aria-label={`${title} navigation`} className={`flex-1 space-y-1 px-3 ${collapsed ? "pt-5" : "pt-0"}`}>
        {nav.map((item) => {
          const Icon = item.icon;
          const selected = item.id === active;
          return <button type="button" key={item.id} title={collapsed ? item.label : undefined} aria-current={selected ? "page" : undefined} onClick={() => goTo(item.id)} className={`flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring ${selected ? "bg-sidebar-accent text-white ring-1 ring-inset ring-white/10" : "text-slate-300 hover:bg-white/5 hover:text-white"} ${collapsed ? "justify-center px-0" : ""}`}>
            <Icon className={`size-[18px] shrink-0 ${selected ? "text-sidebar-primary" : "text-slate-400"}`} aria-hidden="true" />
            {!collapsed && <span>{item.label}</span>}
          </button>;
        })}
      </nav>
      <div className={`py-4 ${collapsed ? "px-2" : "px-4"}`}>
        {collapsed && <ShieldCheck aria-label="Secure workspace" className="mx-auto size-5 text-slate-400" />}
      </div>
    </aside>

    <div className={`min-h-screen transition-[padding] duration-200 ${collapsed ? "lg:pl-[76px]" : "lg:pl-64"}`}>
      <header className="sticky top-0 z-20 flex h-[72px] items-center justify-between gap-4 border-b border-border bg-white px-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" onClick={() => setMobileOpen(true)} className="rounded-md p-2 text-slate-600 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden" aria-label="Open navigation"><Menu className="size-5" /></button>
          <div className="min-w-0"><p className="truncate text-xs text-muted-foreground">{title} <span className="px-1 text-slate-300">/</span> {sectionTitles[active]}</p><p className="mt-0.5 truncate text-sm font-medium text-slate-900">{centerLabel}</p></div>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {allInventoryCenters.length > 1 && <label className="hidden items-center gap-2 text-sm text-muted-foreground sm:flex"><span className="sr-only">Select health center</span><select aria-label="Select health center" value={selectedCenterId} onChange={(event) => setSelectedCenterId(event.target.value)} className="h-9 max-w-52 rounded-lg border border-input bg-white px-2.5 text-sm text-slate-800 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {role === "system_administrator" && <option value="">All health centers</option>}{allInventoryCenters.map((center) => <option key={center.id} value={center.id}>{center.name} · {center.barangay}</option>)}
          </select></label>}
          <div className="hidden max-w-48 text-right sm:block"><p className="truncate text-sm font-medium text-slate-900">{fullName || email || "MedSync user"}</p><p className="truncate text-xs text-muted-foreground">{email}</p></div>
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-soft text-sm font-semibold text-primary">{(fullName || email || "M").slice(0, 1).toUpperCase()}</span>
          <LogoutButton />
        </div>
      </header>

      {allInventoryCenters.length > 1 && <div className="border-b border-border bg-white px-4 py-2 sm:hidden"><label className="flex items-center gap-2 text-xs text-muted-foreground">Health center<select aria-label="Select health center" value={selectedCenterId} onChange={(event) => setSelectedCenterId(event.target.value)} className="h-9 flex-1 rounded-lg border border-input bg-white px-2 text-sm text-slate-800">{role === "system_administrator" && <option value="">All health centers</option>}{allInventoryCenters.map((center) => <option key={center.id} value={center.id}>{center.name} · {center.barangay}</option>)}</select></label></div>}

      <main className="workspace-main healthcare-canvas mx-auto w-full max-w-[1440px] px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
        <div className="mb-4 flex justify-end"><button type="button" onClick={() => setRefreshKey((value) => value + 1)} disabled={loading} className={buttonSecondary}><Activity className="size-4" aria-hidden="true" />{loading ? "Refreshing…" : "Refresh data"}</button></div>
        {notice && <div role={notice.kind === "error" ? "alert" : "status"} className={`mb-5 rounded-lg border px-4 py-3 text-sm ${notice.kind === "success" ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-rose-300 bg-rose-50 text-rose-900"}`}>{notice.text}</div>}
        <WorkspaceContent key={selectedCenterId} role={role} userId={userId} active={active} goTo={goTo} loading={loading} errors={errors} centers={centers} profiles={profiles} memberships={memberships} medicines={medicines} batches={batches} stocks={stocks} transactions={transactions} requests={requests} selectedCenterId={selectedCenterId} initialCenters={initialCenters} pendingAction={pendingAction} runAction={runAction} notifyError={(text) => setNotice({ kind: "error", text })} currentDay={currentDay} />
        <footer className="mt-10 border-0 pt-4 text-xs text-muted-foreground">MedSync · Medicine inventory and redistribution</footer>
      </main>
    </div>
  </div>;
}

function WorkspaceContent(props: {
  role: WorkspaceRole; userId: string; active: SectionId; goTo: (section: SectionId) => void; loading: boolean;
  errors: Record<string, string>; centers: Center[]; profiles: Profile[]; memberships: Membership[]; medicines: Medicine[];
  batches: Batch[]; stocks: Stock[]; transactions: Transaction[]; requests: Redistribution[]; selectedCenterId: string;
  initialCenters: WorkspaceCenter[]; pendingAction: string; currentDay: string; runAction: (label: string, action: () => Promise<unknown>) => Promise<void>;
  notifyError: (text: string) => void;
}) {
  const { role, active, goTo, loading, errors, centers, profiles, memberships, medicines, batches, stocks, transactions, requests, selectedCenterId, initialCenters, pendingAction, currentDay, runAction, notifyError, userId } = props;
  const [centerForm, setCenterForm] = useState({ name: "", barangay: "", contactNumber: "" });
  const [medicineForm, setMedicineForm] = useState({ genericName: "", strength: "", dosageForm: "", category: "General", unit: "units" });
  const [membershipForm, setMembershipForm] = useState({ centerId: selectedCenterId, userId: "", role: "staff" as "staff" | "manager" });
  const [batchForm, setBatchForm] = useState({ medicineId: "", lotNumber: "", expirationDate: "", initialQuantity: "0", note: "" });
  const [transactionForm, setTransactionForm] = useState({ batchId: "", transactionType: "stock_in", quantity: "", note: "" });
  const [requestForm, setRequestForm] = useState({ sourceCenterId: "", batchId: "", quantity: "", note: "" });
  const [requestStocks, setRequestStocks] = useState<RequestStock[]>([]);
  const [requestStocksError, setRequestStocksError] = useState("");

  useEffect(() => {
    let alive = true;
    if (!requestForm.sourceCenterId) return;
    void apiRequest<RequestStock[]>(`/redistribution-requests/stock-availability?centerId=${encodeURIComponent(requestForm.sourceCenterId)}`)
      .then((rows) => { if (alive) setRequestStocks(rows); })
      .catch((error) => { if (alive) setRequestStocksError(error instanceof Error ? error.message : "Stock availability could not be loaded."); });
    return () => { alive = false; };
  }, [requestForm.sourceCenterId]);

  const titles: Record<SectionId, { title: string; description: string }> = {
    overview: role === "system_administrator"
      ? { title: "Network overview", description: "Manage the health center network, access assignments, and medicine catalog." }
      : role === "center_manager"
        ? { title: "Center overview", description: "Review medicine availability, upcoming expirations, and redistribution work for your center." }
        : { title: "Inventory overview", description: "Keep batch quantities current and follow expiry and redistribution work at your center." },
    centers: { title: "Health centers", description: "Add centers to the network and maintain their active status." },
    users: { title: "User access", description: "Assign existing Supabase profiles to a health center and manage their roles." },
    medicines: { title: "Medicine catalog", description: "Maintain the medicines used by centers when recording batches." },
    inventory: { title: "Medicine inventory", description: "Track quantities by medicine batch and expiration date." },
    team: { title: "Center staff", description: "Assign inventory staff and manage active center memberships." },
    transactions: { title: "Stock transactions", description: "Record incoming stock, outgoing stock, and adjustments with an audit note." },
    redistribution: { title: "Redistribution", description: "Request medicine from another center and follow approval through transfer." },
    activity: { title: role === "system_administrator" ? "Network activity" : "Stock activity", description: "Review recorded stock movements and redistribution decisions." },
    requests: { title: "Redistribution requests", description: "Request medicine from another center or receive an approved transfer." },
  };

  const expiringSoon = stocks.filter((stock) => {
    const batch = one(stock.batch);
    return batch?.status === "active" && daysUntil(batch.expiration_date, currentDay) <= 30 && daysUntil(batch.expiration_date, currentDay) >= 0;
  });
  const pendingRequests = requests.filter((request) => request.status === "pending");
  const totalUnits = stocks.reduce((sum, stock) => sum + stock.quantity, 0);
  const stockColumns: TableColumn<Stock>[] = [
    { label: "Medicine", value: (row) => <span className="font-medium">{medicineName(one(row.batch))}</span>, sort: (row) => medicineName(one(row.batch)) },
    { label: "Lot number", value: (row) => one(row.batch)?.lot_number ?? "—", sort: (row) => one(row.batch)?.lot_number ?? "" },
    { label: "Expires", value: (row) => { const batch = one(row.batch); const days = batch ? daysUntil(batch.expiration_date, currentDay) : Number.POSITIVE_INFINITY; return <span className={days <= 30 ? "font-semibold text-amber-800" : ""}>{dateLabel(batch?.expiration_date)}</span>; }, sort: (row) => one(row.batch)?.expiration_date ?? "" },
    { label: "Quantity", value: (row) => <span className="font-semibold tabular-nums">{row.quantity} {one(one(row.batch)?.medicine)?.unit ?? "units"}</span>, sort: (row) => row.quantity },
    { label: "Status", value: (row) => one(row.batch) ? <Status value={one(row.batch)!.status} /> : "—" },
  ];
  const transactionColumns: TableColumn<Transaction>[] = [
    { label: "Date", value: (row) => dateLabel(row.created_at), sort: (row) => row.created_at },
    { label: "Medicine / lot", value: (row) => <><span className="font-medium">{medicineName(one(row.batch))}</span><span className="block text-xs text-muted-foreground">{one(row.batch)?.lot_number ?? "—"}</span></> },
    { label: "Movement", value: (row) => <Status value={row.transaction_type} />, sort: (row) => row.transaction_type },
    { label: "Quantity", value: (row) => <span className="tabular-nums">{row.quantity}</span>, sort: (row) => row.quantity },
    { label: "Note", value: (row) => row.note || "—" },
  ];

  function errorFor(...keys: string[]) {
    return keys.map((key) => errors[key]).find(Boolean);
  }

  function inventoryError() {
    return errorFor("medicines", "batches", "stocks");
  }

  function RequestTable({ rows }: { rows: Redistribution[] }) {
    const columns: TableColumn<Redistribution>[] = [
      { label: "Requested", value: (row) => dateLabel(row.created_at), sort: (row) => row.created_at },
      { label: "From", value: (row) => { const center = one(row.source); return center ? `${center.name} · ${center.barangay}` : row.source_center_id.slice(0, 8); } },
      { label: "To", value: (row) => { const center = one(row.destination); return center ? `${center.name} · ${center.barangay}` : row.destination_center_id.slice(0, 8); } },
      { label: "Batches", value: (row) => row.items?.length ?? 0, sort: (row) => row.items?.length ?? 0 },
      { label: "Status", value: (row) => <Status value={row.status} />, sort: (row) => row.status },
      { label: "Action", value: (row) => <div className="flex flex-wrap gap-1.5">{requestActions(row).map((action) => <button disabled={pendingAction === row.id} type="button" key={action} onClick={() => transitionRequest(row, action)} className={`${buttonSecondary} min-h-8 px-2 text-xs`}>{actionLabel(action)}</button>)}</div> },
    ];
    return <DataTable loading={loading} error={Boolean(errors.requests)} columns={columns} rows={rows} searchText={(row) => `${one(row.source)?.name ?? ""} ${one(row.destination)?.name ?? ""} ${row.status} ${row.note ?? ""}`} emptyText="No redistribution requests yet. Requests will appear here when a center submits one." />;
  }

  function requestActions(request: Redistribution): string[] {
    const sourceManager = role === "center_manager" && request.source_center_id === selectedCenterId;
    const sourceUser = (role === "center_manager" || role === "inventory_staff") && request.source_center_id === selectedCenterId;
    const destinationManager = role === "center_manager" && request.destination_center_id === selectedCenterId;
    const canCancel = request.requester_user_id === userId || destinationManager;
    const actions: string[] = [];
    if (request.status === "pending" && sourceManager) actions.push("approve", "reject");
    if (request.status === "pending" && canCancel) actions.push("cancel");
    if (request.status === "approved" && sourceUser) actions.push("fulfill");
    return actions;
  }

  function actionLabel(action: string) {
    return action === "fulfill" ? "Send transfer" : action.charAt(0).toUpperCase() + action.slice(1);
  }

  function transitionRequest(request: Redistribution, action: string) {
    const confirmText: Record<string, string> = {
      approve: "Approve this stock request? Your center will still need to send the transfer.",
      reject: "Reject this redistribution request?",
      cancel: "Cancel this pending redistribution request?",
      fulfill: "Confirm sending this transfer? This will move the requested quantities to the requesting center and record both stock movements.",
    };
    if (typeof window !== "undefined" && !window.confirm(confirmText[action] ?? "Continue?")) return;
    void runAction(`Request ${action}`, () => apiPatch(`/redistribution-requests/${request.id}/status`, { action }));
  }

  function submitForm(event: FormEvent<HTMLFormElement>, label: string, action: () => Promise<unknown>) {
    event.preventDefault();
    void runAction(label, action);
  }

  function CenterTable() {
    const columns: TableColumn<Center>[] = [
      { label: "Center", value: (row) => <span className="font-medium">{row.name}</span>, sort: (row) => row.name },
      { label: "Barangay", value: (row) => row.barangay, sort: (row) => row.barangay },
      { label: "Contact", value: (row) => row.contact_number || "—" },
      { label: "Status", value: (row) => <Status value={row.status} />, sort: (row) => row.status },
      { label: "Action", value: (row) => <button type="button" className={`${buttonSecondary} min-h-8 px-2 text-xs`} onClick={() => { const next = row.status === "active" ? "inactive" : "active"; if (window.confirm(`${next === "inactive" ? "Deactivate" : "Reactivate"} ${row.name}?`)) void runAction(`Center ${next}`, () => apiPatch(`/health-centers/${row.id}/status`, { status: next })); }}>{row.status === "active" ? "Deactivate" : "Reactivate"}</button> },
    ];
    return <DataTable loading={loading} error={Boolean(errors.centers)} columns={columns} rows={centers} searchText={(row) => `${row.name} ${row.barangay} ${row.contact_number ?? ""}`} emptyText="No health centers are visible to this account yet." />;
  }

  function MembershipTable() {
    const columns: TableColumn<Membership>[] = [
      { label: "User", value: (row) => <><span className="font-medium">{one(row.profile)?.full_name || "Profile name not set"}</span><span className="block max-w-[15rem] truncate text-xs text-muted-foreground">{row.user_id}</span></>, sort: (row) => one(row.profile)?.full_name ?? row.user_id },
      { label: "Health center", value: (row) => { const center = one(row.center); return center ? `${center.name} · ${center.barangay}` : row.center_id.slice(0, 8); } },
      { label: "Role", value: (row) => <Status value={row.role} />, sort: (row) => row.role },
      { label: "Status", value: (row) => <Status value={row.status} />, sort: (row) => row.status },
      { label: "Action", value: (row) => <button type="button" className={`${buttonSecondary} min-h-8 px-2 text-xs`} onClick={() => { const status = row.status === "active" ? "suspended" : "active"; if (window.confirm(`${status === "suspended" ? "Suspend" : "Reactivate"} this ${row.role} membership?`)) void runAction(`Membership ${status}`, () => apiPost("/center-memberships", { centerId: row.center_id, userId: row.user_id, role: row.role, status })); }}>{row.status === "active" ? "Suspend" : "Reactivate"}</button> },
    ];
    return <DataTable loading={loading} error={Boolean(errors.memberships)} columns={columns} rows={memberships} searchText={(row) => `${one(row.profile)?.full_name ?? ""} ${row.user_id} ${one(row.center)?.name ?? ""} ${row.role} ${row.status}`} emptyText="No user memberships are recorded yet. Assign an existing profile below." />;
  }

  function ProfileDirectoryTable() {
    const rows = profiles.map((profile) => ({ ...profile, id: profile.user_id }));
    const columns: TableColumn<Profile>[] = [
      { label: "Profile", value: (row) => <><span className="font-medium">{row.full_name || "Name not set"}</span><span className="block max-w-[15rem] truncate text-xs text-muted-foreground">{row.user_id}</span></>, sort: (row) => row.full_name || row.user_id },
      { label: "Account", value: (row) => <Status value={row.account_status} />, sort: (row) => row.account_status },
      { label: "Center assignments", value: (row) => memberships.filter((membership) => membership.user_id === row.user_id).length, sort: (row) => memberships.filter((membership) => membership.user_id === row.user_id).length },
      { label: "Joined", value: (row) => dateLabel(row.created_at), sort: (row) => row.created_at ?? "" },
      { label: "Action", value: (row) => <button type="button" className={`${buttonSecondary} min-h-8 px-2 text-xs`} disabled={Boolean(pendingAction)} onClick={() => {
        const fullName = window.prompt("Enter this user's display name (1–150 characters).", row.full_name);
        if (fullName === null) return;
        const trimmedName = fullName.trim();
        if (!trimmedName || trimmedName.length > 150) {
          notifyError("Name must be between 1 and 150 characters.");
          return;
        }
        void runAction("Profile name updated", () => apiPatch(`/profiles/${row.user_id}/name`, { fullName: trimmedName }));
      }}>Edit name</button> },
    ];
    return <DataTable loading={loading} error={Boolean(errors.profiles)} columns={columns} rows={rows} searchText={(row) => `${row.full_name} ${row.user_id} ${row.account_status}`} emptyText="No Supabase Auth profiles are visible yet. New accounts appear here after signup." />;
  }

  function MedicineTable() {
    const columns: TableColumn<Medicine>[] = [
      { label: "Generic name", value: (row) => <span className="font-medium">{row.generic_name}</span>, sort: (row) => row.generic_name },
      { label: "Strength", value: (row) => row.strength, sort: (row) => row.strength },
      { label: "Form", value: (row) => row.dosage_form, sort: (row) => row.dosage_form },
      { label: "Category", value: (row) => row.category },
      { label: "Unit", value: (row) => row.unit },
      { label: "Status", value: (row) => <Status value={row.status} /> },
    ];
    return <DataTable loading={loading} error={Boolean(errors.medicines)} columns={columns} rows={medicines} searchText={(row) => `${row.generic_name} ${row.strength} ${row.dosage_form} ${row.category}`} emptyText="The medicine catalog is empty. Add a medicine to begin recording batches." />;
  }

  function TransferTable({ rows }: { rows: Transaction[] }) {
    return <DataTable loading={loading} error={Boolean(errors.transactions)} columns={transactionColumns} rows={rows} searchText={(row) => `${medicineName(one(row.batch))} ${one(row.batch)?.lot_number ?? ""} ${row.transaction_type} ${row.note ?? ""}`} emptyText="No stock transactions have been recorded yet." />;
  }

  const centerOptions = role === "system_administrator" ? centers : initialCenters;
  const sourceCenters = centers.filter((center) => center.status === "active" && center.id !== selectedCenterId);
  const transactionBatches = batches
    .filter((batch) => batch.status === "active" && daysUntil(batch.expiration_date, currentDay) >= 0)
    .map((batch) => ({
      batch_id: batch.id,
      batch,
      center_id: selectedCenterId,
      quantity: stocks.find((stock) => stock.center_id === selectedCenterId && stock.batch_id === batch.id)?.quantity ?? 0,
    }))
    .filter((stock) => stock.quantity > 0 || ["stock_in", "adjustment_in"].includes(transactionForm.transactionType));

  function CreateCenterForm() {
    return <form className="grid gap-4 md:grid-cols-2" onSubmit={(event) => submitForm(event, "Health center created", async () => {
      await apiPost("/health-centers", centerForm);
      setCenterForm({ name: "", barangay: "", contactNumber: "" });
    })}>
      <Field label="Health center name"><input required minLength={2} maxLength={150} className={controlClass} value={centerForm.name} onChange={(event) => setCenterForm({ ...centerForm, name: event.target.value })} placeholder="Health center name" /></Field>
      <Field label="Barangay"><input required maxLength={150} className={controlClass} value={centerForm.barangay} onChange={(event) => setCenterForm({ ...centerForm, barangay: event.target.value })} placeholder="Barangay" /></Field>
      <Field label="Contact number (optional)"><input maxLength={40} className={controlClass} value={centerForm.contactNumber} onChange={(event) => setCenterForm({ ...centerForm, contactNumber: event.target.value })} placeholder="Contact number" /></Field>
      <div className="flex items-end"><button className={buttonPrimary} type="submit" disabled={pendingAction === "Health center created"}><Building2 className="size-4" />Add health center</button></div>
    </form>;
  }

  function CreateMedicineForm() {
    return <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(event) => submitForm(event, "Medicine added", async () => {
      await apiPost("/medicines", medicineForm);
      setMedicineForm({ genericName: "", strength: "", dosageForm: "", category: "General", unit: "units" });
    })}>
      <Field label="Generic name"><input required minLength={2} maxLength={150} className={controlClass} value={medicineForm.genericName} onChange={(event) => setMedicineForm({ ...medicineForm, genericName: event.target.value })} placeholder="Generic medicine name" /></Field>
      <Field label="Strength"><input required maxLength={80} className={controlClass} value={medicineForm.strength} onChange={(event) => setMedicineForm({ ...medicineForm, strength: event.target.value })} placeholder="e.g. 500 mg" /></Field>
      <Field label="Dosage form"><input required maxLength={80} className={controlClass} value={medicineForm.dosageForm} onChange={(event) => setMedicineForm({ ...medicineForm, dosageForm: event.target.value })} placeholder="e.g. tablet" /></Field>
      <Field label="Category"><input maxLength={80} className={controlClass} value={medicineForm.category} onChange={(event) => setMedicineForm({ ...medicineForm, category: event.target.value })} /></Field>
      <Field label="Inventory unit"><input required maxLength={30} className={controlClass} value={medicineForm.unit} onChange={(event) => setMedicineForm({ ...medicineForm, unit: event.target.value })} placeholder="tablets, bottles, vials" /></Field>
      <div className="flex items-end"><button className={buttonPrimary} type="submit"><Pill className="size-4" />Add medicine</button></div>
    </form>;
  }

  function MembershipForm() {
    return <form className="grid gap-4 md:grid-cols-2 xl:grid-cols-4" onSubmit={(event) => submitForm(event, "User access updated", () => apiPost("/center-memberships", { ...membershipForm, status: "active" }))}>
      <Field label="User profile"><select required className={controlClass} value={membershipForm.userId} onChange={(event) => setMembershipForm({ ...membershipForm, userId: event.target.value })}><option value="">Choose a profile</option>{profiles.map((profile) => <option key={profile.user_id} value={profile.user_id}>{profile.full_name || "Name not set"} · {profile.user_id.slice(0, 8)}</option>)}</select></Field>
      <Field label="Health center"><select required className={controlClass} value={membershipForm.centerId} onChange={(event) => setMembershipForm({ ...membershipForm, centerId: event.target.value })}><option value="">Choose a center</option>{centerOptions.map((center) => <option key={center.id} value={center.id}>{center.name} · {center.barangay}</option>)}</select></Field>
      <Field label="Role"><select className={controlClass} value={membershipForm.role} onChange={(event) => setMembershipForm({ ...membershipForm, role: event.target.value as "staff" | "manager" })}>{role === "system_administrator" && <option value="manager">Center Manager</option>}<option value="staff">Inventory Staff</option></select></Field>
      <div className="flex items-end"><button className={buttonPrimary} type="submit" disabled={!profiles.length || !centerOptions.length}><Users className="size-4" />Assign access</button></div>
      {!profiles.length && <p className="text-xs text-muted-foreground md:col-span-2 xl:col-span-4">Create the account in Supabase Auth first. Its profile will appear here after the next refresh.</p>}
    </form>;
  }

  function CreateBatchForm() {
    return <form className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" onSubmit={(event) => submitForm(event, "Medicine batch recorded", async () => {
      await apiPost("/medicine-batches", { centerId: selectedCenterId, ...batchForm, initialQuantity: Number(batchForm.initialQuantity) });
      setBatchForm({ medicineId: "", lotNumber: "", expirationDate: "", initialQuantity: "0", note: "" });
    })}>
      <Field label="Medicine"><select required className={controlClass} value={batchForm.medicineId} onChange={(event) => setBatchForm({ ...batchForm, medicineId: event.target.value })}><option value="">Choose a medicine</option>{medicines.filter((medicine) => medicine.status === "active").map((medicine) => <option key={medicine.id} value={medicine.id}>{medicine.generic_name} · {medicine.strength}</option>)}</select></Field>
      <Field label="Lot number"><input required maxLength={80} className={controlClass} value={batchForm.lotNumber} onChange={(event) => setBatchForm({ ...batchForm, lotNumber: event.target.value })} placeholder="Printed lot number" /></Field>
      <Field label="Expiration date"><input required type="date" min={nextDay(currentDay)} className={controlClass} value={batchForm.expirationDate} onChange={(event) => setBatchForm({ ...batchForm, expirationDate: event.target.value })} /></Field>
      <Field label="Opening quantity"><input required type="number" min="0" step="1" className={controlClass} value={batchForm.initialQuantity} onChange={(event) => setBatchForm({ ...batchForm, initialQuantity: event.target.value })} /></Field>
      <Field label="Note (optional)"><input maxLength={500} className={controlClass} value={batchForm.note} onChange={(event) => setBatchForm({ ...batchForm, note: event.target.value })} placeholder="Source or receiving note" /></Field>
      <div className="flex items-end"><button className={buttonPrimary} type="submit" disabled={!selectedCenterId || !medicines.length}><PackagePlus className="size-4" />Record batch</button></div>
    </form>;
  }

  function StockTransactionForm() {
    return <form className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" onSubmit={(event) => submitForm(event, "Stock transaction recorded", async () => {
      await apiPost("/stock-transactions", { centerId: selectedCenterId, batchId: transactionForm.batchId, transactionType: transactionForm.transactionType, quantity: Number(transactionForm.quantity), note: transactionForm.note });
      setTransactionForm({ ...transactionForm, quantity: "", note: "" });
    })}>
      <Field label="Medicine batch"><select required className={controlClass} value={transactionForm.batchId} onChange={(event) => setTransactionForm({ ...transactionForm, batchId: event.target.value })}><option value="">Choose a batch</option>{transactionBatches.map((stock) => <option key={stock.batch_id} value={stock.batch_id}>{medicineName(one(stock.batch))} · {one(stock.batch)?.lot_number} · {stock.quantity} available</option>)}</select></Field>
      <Field label="Movement"><select className={controlClass} value={transactionForm.transactionType} onChange={(event) => setTransactionForm({ ...transactionForm, transactionType: event.target.value })}><option value="stock_in">Stock received</option><option value="stock_out">Stock issued</option><option value="adjustment_in">Positive adjustment</option><option value="adjustment_out">Negative adjustment</option></select></Field>
      <Field label="Quantity"><input required type="number" min="1" step="1" className={controlClass} value={transactionForm.quantity} onChange={(event) => setTransactionForm({ ...transactionForm, quantity: event.target.value })} /></Field>
      <Field label="Note (optional)"><input maxLength={500} className={controlClass} value={transactionForm.note} onChange={(event) => setTransactionForm({ ...transactionForm, note: event.target.value })} placeholder="Transaction reason" /></Field>
      <div className="sm:col-span-2 xl:col-span-4"><button className={buttonPrimary} type="submit" disabled={!selectedCenterId || !transactionBatches.length}><ArrowDownLeft className="size-4" />Save stock movement</button></div>
    </form>;
  }

  function RedistributionForm() {
    return <form className="grid gap-4 md:grid-cols-2 xl:grid-cols-4" onSubmit={(event) => submitForm(event, "Redistribution request submitted", async () => {
      await apiPost("/redistribution-requests", { sourceCenterId: requestForm.sourceCenterId, destinationCenterId: selectedCenterId, note: requestForm.note, items: [{ batchId: requestForm.batchId, quantity: Number(requestForm.quantity) }] });
      setRequestForm({ sourceCenterId: "", batchId: "", quantity: "", note: "" });
    })}>
      <Field label="Request stock from"><select required className={controlClass} value={requestForm.sourceCenterId} onChange={(event) => { setRequestStocks([]); setRequestStocksError(""); setRequestForm({ ...requestForm, sourceCenterId: event.target.value, batchId: "" }); }}><option value="">Choose a health center</option>{sourceCenters.map((center) => <option key={center.id} value={center.id}>{center.name} · {center.barangay}</option>)}</select></Field>
      <Field label="Medicine batch"><select required className={controlClass} value={requestForm.batchId} onChange={(event) => setRequestForm({ ...requestForm, batchId: event.target.value })}><option value="">Choose an available batch</option>{requestStocks.map((stock) => {
        const batch = batches.find((candidate) => candidate.id === stock.batch_id);
        return batch ? <option key={stock.batch_id} value={stock.batch_id}>{medicineName(batch)} · {batch.lot_number} · {stock.quantity} available</option> : null;
      })}</select></Field>
      <Field label="Quantity"><input required type="number" min="1" step="1" className={controlClass} value={requestForm.quantity} onChange={(event) => setRequestForm({ ...requestForm, quantity: event.target.value })} /></Field>
      <Field label="Reason (optional)"><input maxLength={1000} className={controlClass} value={requestForm.note} onChange={(event) => setRequestForm({ ...requestForm, note: event.target.value })} placeholder="What does your center need?" /></Field>
      <div className="flex items-end md:col-span-1 xl:col-span-3"><button type="submit" className={buttonPrimary} disabled={!requestForm.sourceCenterId || !requestForm.batchId}><ArrowRightLeft className="size-4" />Submit request</button></div>
      {requestStocksError && <p role="alert" className="text-sm text-rose-700 md:col-span-2 xl:col-span-4">{requestStocksError}</p>}
      <p className="text-xs leading-5 text-muted-foreground md:col-span-2 xl:col-span-4">Requests go to the source center manager. Stock is checked again when that center confirms the transfer.</p>
    </form>;
  }

  function overview() {
    if (role === "system_administrator") return <>
      <PageTitle title={titles.overview.title} description={titles.overview.description} action={<button type="button" className={buttonPrimary} onClick={() => goTo("centers")}><Building2 className="size-4" />Add a health center</button>} />
      <SummaryStrip items={[
        { label: "Health centers", value: errors.centers ? "—" : centers.length, detail: errors.centers ? "Directory could not be loaded" : `${centers.filter((center) => center.status === "active").length} active in the directory`, icon: Building2, tone: "blue" },
        { label: "User profiles", value: errors.profiles ? "—" : profiles.length, detail: errors.profiles ? "Directory could not be loaded" : "Accounts available for center access", icon: Users, tone: "teal" },
        { label: "Pending requests", value: errors.requests ? "—" : pendingRequests.length, detail: errors.requests ? "Requests could not be loaded" : "Redistribution requests awaiting review", icon: ClipboardList, tone: "amber" },
      ]} />
      <div className="grid items-start gap-5 xl:grid-cols-[1.15fr_0.85fr]">
        <Panel title="Health center directory" description="Current centers and their operating status" action={<button type="button" className={buttonSecondary} onClick={() => goTo("centers")}>Manage centers</button>}>
          <DataError message={errors.centers} />
          <DataTable loading={loading} error={Boolean(errors.centers)} columns={[
            { label: "Center", value: (row: Center) => <span className="font-medium">{row.name}</span>, sort: (row: Center) => row.name },
            { label: "Barangay", value: (row: Center) => row.barangay, sort: (row: Center) => row.barangay },
            { label: "Status", value: (row: Center) => <Status value={row.status} /> },
          ]} rows={centers.slice(0, 6)} searchText={(row) => `${row.name} ${row.barangay}`} emptyText="Add a health center to begin setting up the network." />
        </Panel>
        <div className="space-y-5">
          <Panel title="User access" description="Assign profiles to the right health center and role" action={<button type="button" className={buttonSecondary} onClick={() => goTo("users")}>Manage users</button>}>
            <DataError message={errors.profiles || errors.memberships} />
            {memberships.length ? <ul className="divide-y divide-border">{memberships.slice(0, 5).map((membership) => <li className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0" key={membership.id}><span className="min-w-0"><span className="block truncate text-sm font-medium">{one(membership.profile)?.full_name || "Profile name not set"}</span><span className="block truncate text-xs text-muted-foreground">{one(membership.center)?.name ?? membership.center_id.slice(0, 8)}</span></span><Status value={membership.role} /></li>)}</ul> : !errors.memberships && <EmptyMessage>No center memberships are assigned yet.</EmptyMessage>}
          </Panel>
          <Panel title="Catalog and operations" description="The live system shows data from Supabase, not sample figures">
            <div className="flex flex-wrap gap-2"><button type="button" className={buttonSecondary} onClick={() => goTo("medicines")}><Pill className="size-4" />Medicine catalog</button><button type="button" className={buttonSecondary} onClick={() => goTo("activity")}><Activity className="size-4" />Network activity</button></div>
            {loading && <p className="mt-4 text-sm text-muted-foreground">Loading current network data…</p>}
          </Panel>
        </div>
      </div>
    </>;

    const expiring = expiringSoon.length;
    return <>
      <PageTitle title={titles.overview.title} description={titles.overview.description} action={<button type="button" className={buttonPrimary} onClick={() => goTo(role === "center_manager" ? "redistribution" : "transactions")}>{role === "center_manager" ? <ArrowLeftRight className="size-4" /> : <ArrowDownLeft className="size-4" />}{role === "center_manager" ? "Review redistribution" : "Record stock movement"}</button>} />
      <SummaryStrip items={[
        { label: "Units on hand", value: errors.stocks ? "—" : totalUnits.toLocaleString(), detail: errors.stocks ? "Balances could not be loaded" : "Current balance across visible batches", icon: Boxes, tone: "blue" },
        { label: "Batch records", value: errors.stocks ? "—" : stocks.length, detail: errors.stocks ? "Balances could not be loaded" : "Batches with a center stock record", icon: Pill, tone: "teal" },
        { label: "Expiring within 30 days", value: errors.stocks ? "—" : expiring, detail: errors.stocks ? "Expiration data could not be loaded" : expiring ? "Check each listed batch before issuing" : "No visible batches in this window", icon: CalendarDays, tone: "amber" },
      ]} />
      <div className="grid items-start gap-5 xl:grid-cols-[1.15fr_0.85fr]">
        <Panel title="Medicine availability" description="Balances are grouped by batch so expiry dates stay visible" action={<button type="button" className={buttonSecondary} onClick={() => goTo("inventory")}>Open inventory</button>}>
          <DataError message={inventoryError()} inventory />
          {loading && <p className="py-4 text-sm text-muted-foreground">Loading center inventory…</p>}
          <DataTable loading={loading} error={Boolean(errors.stocks)} columns={stockColumns.slice(0, 4)} rows={stocks.slice(0, 8)} searchText={(row) => `${medicineName(one(row.batch))} ${one(row.batch)?.lot_number ?? ""}`} emptyText="No stock records yet. Record a batch with its opening quantity to begin." />
        </Panel>
        <div className="space-y-5">
          <Panel title="Expiration watch" description="Active batches expiring in the next 30 days">
            <DataError message={errors.batches} inventory />
            {expiringSoon.length ? <ul className="divide-y divide-border">{expiringSoon.slice(0, 6).map((stock) => { const batch = one(stock.batch); return <li key={stock.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"><span><span className="block text-sm font-medium">{medicineName(batch)}</span><span className="mt-0.5 block text-xs text-muted-foreground">Lot {batch?.lot_number} · {stock.quantity} units</span></span><span className="shrink-0 text-right text-xs font-semibold text-amber-800">{dateLabel(batch?.expiration_date)}</span></li>; })}</ul> : !errors.stocks && <EmptyMessage>No active batches in the next 30 days.</EmptyMessage>}
          </Panel>
          <Panel title="Redistribution queue" description="Requests currently visible to this center" action={<button type="button" className={buttonSecondary} onClick={() => goTo(role === "center_manager" ? "redistribution" : "requests")}>Open requests</button>}>
            <DataError message={errors.requests} inventory />
            {pendingRequests.length ? <ul className="divide-y divide-border">{pendingRequests.slice(0, 4).map((request) => <li className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0" key={request.id}><span className="truncate text-sm">{one(request.source)?.name ?? "Source center"} → {one(request.destination)?.name ?? "Destination center"}</span><Status value="pending" /></li>)}</ul> : !errors.requests && <EmptyMessage>No pending requests are visible.</EmptyMessage>}
          </Panel>
        </div>
      </div>
    </>;
  }

  function panelContent() {
    switch (active) {
      case "overview": return overview();
      case "centers": return <>
        <PageTitle {...titles.centers} />
        <DataError message={errors.centers} />
        <div className="space-y-5"><Panel title="Add a health center" description="The center is created through the administrator-only database function">{CreateCenterForm()}</Panel><Panel title="Network directory">{CenterTable()}</Panel></div>
      </>;
      case "users":
      case "team": return <>
        <PageTitle {...(active === "users" ? titles.users : titles.team)} />
        <DataError message={errors.profiles || errors.memberships} />
        <div className="space-y-5">
          {active === "users" && <Panel title="Account directory" description="These profiles come from Supabase Auth. New users must register before an administrator assigns center access.">{ProfileDirectoryTable()}</Panel>}
          <Panel title="Assign center access" description={role === "center_manager" ? "Center managers can assign and suspend inventory staff at their own center." : "Managers may assign staff; only administrators may assign center managers."}>{MembershipForm()}</Panel>
          <Panel title="Current memberships">{MembershipTable()}</Panel>
        </div>
      </>;
      case "medicines": return <>
        <PageTitle {...titles.medicines} />
        <DataError message={errors.medicines} inventory />
        <div className="space-y-5"><Panel title="Add a medicine" description="Medicine catalog entries are shared across active health centers">{CreateMedicineForm()}</Panel><Panel title="Catalog">{MedicineTable()}</Panel></div>
      </>;
      case "inventory": return <>
        <PageTitle {...titles.inventory} action={<button type="button" className={buttonSecondary} onClick={() => goTo(role === "inventory_staff" ? "transactions" : "activity")}>View stock history</button>} />
        <DataError message={inventoryError()} inventory />
        <div className="space-y-5"><Panel title="Add a new lot" description="Opening quantity is recorded with an auditable stock-in transaction. For an existing shared lot, record stock-in from Stock transactions.">{CreateBatchForm()}</Panel><Panel title="Current balances" description="Quantities are tracked independently for each batch"><DataTable loading={loading} error={Boolean(errors.stocks)} columns={stockColumns} rows={stocks} searchText={(row) => `${medicineName(one(row.batch))} ${one(row.batch)?.lot_number ?? ""} ${one(one(row.batch)?.medicine)?.category ?? ""}`} emptyText="No batches in this center yet. Use the form above to record an incoming batch." /></Panel><Panel title="Expiration watch"><ul className="divide-y divide-border">{loading ? <li className="py-3 text-sm text-muted-foreground">Loading expiration dates…</li> : errors.stocks ? <li className="py-3 text-sm text-muted-foreground">Expiration data could not be loaded.</li> : expiringSoon.length ? expiringSoon.map((stock) => { const batch = one(stock.batch); return <li className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0" key={stock.id}><span className="text-sm font-medium">{medicineName(batch)} · Lot {batch?.lot_number}</span><span className="text-sm text-amber-800">Expires {dateLabel(batch?.expiration_date)} · {stock.quantity} on hand</span></li>; }) : <li className="text-sm text-muted-foreground">No active batches expire within 30 days.</li>}</ul></Panel></div>
      </>;
      case "transactions": return <>
        <PageTitle {...titles.transactions} />
        <DataError message={errorFor("stocks", "batches", "transactions")} inventory />
        <div className="space-y-5"><Panel title="Record a stock movement" description="The stock balance and transaction record are saved together">{StockTransactionForm()}</Panel><Panel title="Transaction history">{TransferTable({ rows: transactions })}</Panel></div>
      </>;
      case "redistribution":
      case "requests": return <>
        <PageTitle {...(active === "requests" ? titles.requests : titles.redistribution)} />
        <DataError message={errorFor("requests", "stocks", "centers")} inventory />
        <div className="space-y-5"><Panel title="New stock request" description="Choose a source center and the batch your center needs. The source center manager reviews it.">{RedistributionForm()}</Panel><Panel title="Request tracking" description="Review, cancellation, and transfer actions follow your center role">{RequestTable({ rows: requests })}</Panel></div>
      </>;
      case "activity": return <>
        <PageTitle {...titles.activity} />
        <DataError message={errorFor("transactions", "requests")} inventory />
        <div className="space-y-5"><Panel title="Stock transactions">{TransferTable({ rows: transactions })}</Panel><Panel title="Redistribution requests">{RequestTable({ rows: requests })}</Panel></div>
      </>;
      default: return null;
    }
  }

  return panelContent();
}
