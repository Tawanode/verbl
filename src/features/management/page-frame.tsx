"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import type { Store } from "@/application/repositories";
import { AppShell } from "@/components/app-shell";
import type { HealthResponse } from "@/features/counter/api-client";
import { getStoredActiveStoreId, setStoredActiveStoreId } from "@/features/shared/preferences";
import { managementApi } from "./management-api";

export function useStoreShellContext() {
  const [stores, setStores] = useState<Store[]>([]);
  const [activeStoreId, setActiveStoreId] = useState<string>("");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const reloadStores = useCallback(async () => {
    setBootLoading(true);
    setBootError(null);
    try {
      const [h, list] = await Promise.all([
        managementApi.health().catch(() => null),
        managementApi.stores(),
      ]);
      setHealth(h);
      setStores(list);
      const saved = getStoredActiveStoreId();
      const target =
        (saved ? list.find((s) => s.id === saved) : undefined) ??
        list.find((s) => s.id === "sweets") ??
        list[0];
      if (!target) {
        setBootError("No business profiles found in the database.");
      } else {
        setStoredActiveStoreId(target.id);
        setActiveStoreId(target.id);
      }
    } catch (err) {
      setBootError(err instanceof Error ? err.message : "Unable to load store profiles.");
    } finally {
      setBootLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void reloadStores();
    });
    return () => {
      active = false;
    };
  }, [reloadStores]);

  const selectStore = useCallback((storeId: string) => {
    setStoredActiveStoreId(storeId);
    setActiveStoreId(storeId);
  }, []);

  const refreshStoresOnly = useCallback(async () => {
    const list = await managementApi.stores();
    setStores(list);
  }, []);

  const activeStore = useMemo(
    () => stores.find((s) => s.id === activeStoreId) ?? null,
    [activeStoreId, stores],
  );

  return {
    stores,
    activeStore,
    activeStoreId,
    health,
    bootLoading,
    bootError,
    selectStore,
    reloadStores,
    refreshStoresOnly,
  };
}

interface ManagementFrameProps {
  title: string;
  subtitle?: string;
  headerActions?: ReactNode;
  shell: ReturnType<typeof useStoreShellContext>;
  children: ReactNode;
}

export function ManagementPageFrame({
  title,
  subtitle,
  headerActions,
  shell,
  children,
}: ManagementFrameProps) {
  return (
    <AppShell
      stores={shell.stores}
      activeStore={shell.activeStore}
      activeStoreId={shell.activeStoreId}
      switchingStore={shell.bootLoading}
      pageTitle={title}
      pageSubtitle={subtitle}
      health={shell.health}
      onSelectStore={shell.selectStore}
      headerActions={headerActions}
    >
      {shell.bootError ? (
        <div className="mx-auto max-w-lg p-6">
          <div
            role="alert"
            className="rounded-panel border border-danger/35 bg-danger-bg p-5 text-danger"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="space-y-3">
                <div>
                  <p className="text-sm font-semibold">Unable to connect to store data</p>
                  <p className="mt-1 text-xs">{shell.bootError}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void shell.reloadStores()}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-control border border-danger/40 bg-surface px-3.5 text-xs font-semibold text-foreground hover:bg-surface-muted"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : shell.bootLoading || !shell.activeStoreId ? (
        <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-24 animate-pulse rounded-card border border-border bg-surface p-4"
              />
            ))}
          </div>
          <div className="h-64 animate-pulse rounded-card border border-border bg-surface p-4" />
        </div>
      ) : (
        <div className="mx-auto w-full min-w-0 max-w-6xl space-y-5 p-4 sm:p-6">{children}</div>
      )}
    </AppShell>
  );
}
