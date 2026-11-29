"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  Activity,
  BarChart3,
  BookOpen,
  HelpCircle,
  Menu,
  Mic,
  Package,
  Receipt,
  Settings,
  Store as StoreIcon,
  X,
} from "lucide-react";
import type { Store } from "@/application/repositories";
import type { HealthResponse } from "@/features/counter/api-client";
import type { VoiceLanguageMode } from "@/voice/types";

interface AppShellProps {
  stores: Store[];
  activeStore: Store | null;
  activeStoreId: string;
  switchingStore: boolean;
  pageTitle?: string;
  pageSubtitle?: string;
  cartId?: string;
  cartVersion?: number;
  health: HealthResponse | null;
  languageMode?: VoiceLanguageMode;
  onSelectStore: (storeId: string) => void;
  onChangeLanguageMode?: (mode: VoiceLanguageMode) => void;
  headerActions?: ReactNode;
  children: ReactNode;
}

const PRIMARY_NAV = [
  { href: "/", label: "Live Counter", icon: Mic },
  { href: "/overview", label: "Overview", icon: BarChart3 },
  { href: "/inventory", label: "Inventory", icon: Package },
  { href: "/customers", label: "Customers & Books", icon: BookOpen },
  { href: "/transactions", label: "Transactions", icon: Receipt },
  { href: "/settings", label: "Settings", icon: Settings },
  { href: "/guide", label: "Judge Guide", icon: HelpCircle },
] as const;

export function AppShell({
  stores,
  activeStore,
  activeStoreId,
  switchingStore,
  pageTitle = "Live Counter",
  pageSubtitle,
  cartId,
  cartVersion,
  health,
  languageMode = "hinglish",
  onSelectStore,
  onChangeLanguageMode,
  headerActions,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-foreground px-4 py-5 text-surface">
      <div className="space-y-6">
        <div className="flex items-start justify-between gap-2 px-1">
          <div>
            <h1 className="text-2xl font-bold leading-none tracking-[-0.06em]">
              verbl<span className="text-primary">.</span>
            </h1>
            <p className="mt-1.5 text-xs text-[#B1BBB1]">Words into action.</p>
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-control text-[#B1BBB1] hover:bg-[#1E241E] hover:text-surface lg:hidden"
            aria-label="Close navigation menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="business-profile-select"
            className="flex items-center gap-1.5 px-1 text-xs font-medium text-[#B1BBB1]"
          >
            <StoreIcon className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Business profile
          </label>
          <select
            id="business-profile-select"
            value={activeStoreId}
            disabled={switchingStore || stores.length === 0}
            onChange={(e) => {
              onSelectStore(e.target.value);
              setMobileNavOpen(false);
            }}
            className="min-h-11 w-full rounded-control border border-[#394439] bg-[#191E19] px-3 text-sm font-medium text-surface transition-colors hover:border-[#859285] disabled:opacity-60"
          >
            {stores.length === 0 ? (
              <option value="">Loading profiles…</option>
            ) : (
              stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name} ({store.currency_code})
                </option>
              ))
            )}
          </select>
        </div>

        <nav aria-label="Primary" className="space-y-1">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={() => setMobileNavOpen(false)}
                className={`flex min-h-11 items-center gap-3 rounded-control px-3 text-sm transition-colors ${
                  active
                    ? "bg-[#1E241E] font-semibold text-surface"
                    : "font-medium text-[#D2DAD2] hover:bg-[#191E19] hover:text-surface"
                }`}
              >
                <Icon
                  className={`h-4 w-4 ${active ? "text-primary" : "text-[#9AA69A]"}`}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="space-y-2 border-t border-[#252C25] pt-4 text-xs">
        <a
          href="/api/v1/health"
          className="flex min-h-11 items-center justify-between rounded-control px-2.5 text-[#D2DAD2] transition-colors hover:bg-[#191E19] hover:text-surface"
        >
          <span className="flex items-center gap-2">
            <Activity
              className={`h-3.5 w-3.5 ${health?.ready ? "text-primary" : "text-[#FCD34D]"}`}
              aria-hidden="true"
            />
            <span>Application health</span>
          </span>
          <span className="text-[11px] font-medium text-[#B1BBB1]">
            {health ? (health.ready ? "Ready" : "Check") : "…"}
          </span>
        </a>
        <p className="px-2.5 text-[11px] text-[#8F998F]">
          Local Demo · No API Keys
        </p>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-svh bg-background text-foreground">
      {mobileNavOpen && (
        <div
          className="no-print fixed inset-0 z-40 bg-foreground/45 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Single responsive sidebar (drawer on mobile, persistent rail on desktop) */}
      <aside
        aria-label="Primary navigation"
        className={`no-print shrink-0 border-r border-border ${
          mobileNavOpen
            ? "fixed inset-y-0 left-0 z-50 block w-64 max-w-[85vw] shadow-xl lg:static lg:w-56 lg:shadow-none"
            : "hidden w-56 lg:block"
        }`}
      >
        <div className="sticky top-0 h-svh">{sidebarContent}</div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2 lg:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-control border border-border bg-surface text-foreground hover:bg-surface-muted lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
                  {pageTitle}
                </h2>
                {activeStore && (
                  <span className="inline-flex items-center rounded-control border border-border bg-surface-muted px-2 py-0.5 text-xs font-medium text-foreground">
                    {activeStore.name} · {activeStore.currency_code}
                  </span>
                )}
              </div>
              {pageSubtitle ? (
                <p className="truncate text-xs text-muted-foreground">{pageSubtitle}</p>
              ) : (
                cartId && (
                  <p className="truncate text-xs text-muted-foreground">
                    Cart <span className="font-mono">{cartId}</span>
                    {cartVersion !== undefined ? ` · v${cartVersion}` : ""}
                  </p>
                )
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {headerActions}
            {onChangeLanguageMode && (
              <div
                role="group"
                aria-label="Speech recognition language"
                className="inline-flex rounded-control border border-border bg-surface-muted p-0.5"
              >
                {[
                  { id: "hi" as const, label: "हिन्दी" },
                  { id: "hinglish" as const, label: "Hinglish" },
                  { id: "en" as const, label: "English" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeLanguageMode(opt.id)}
                    aria-pressed={languageMode === opt.id}
                    className={`min-h-9 rounded-[6px] px-2.5 text-xs font-medium transition-colors ${
                      languageMode === opt.id
                        ? "bg-surface text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </header>

        <main id="main-workspace" className="min-w-0 flex-1">
          {children}
        </main>
      </div>
    </div>
  );
}
