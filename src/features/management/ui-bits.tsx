"use client";

import { AlertCircle, RefreshCw, X } from "lucide-react";
import type { ReactNode } from "react";

export function StatCard({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "warning" | "danger" | "lime";
}) {
  const accent =
    tone === "danger"
      ? "border-danger/30 bg-danger-bg/40"
      : tone === "warning"
        ? "border-warning/30 bg-warning-bg/40"
        : tone === "lime"
          ? "border-primary/80 bg-surface"
          : "border-border bg-surface";
  return (
    <div className={`rounded-card border p-4 shadow-2xs ${accent}`}>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="tabular-nums mt-1.5 text-2xl font-bold tracking-tight text-foreground">
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function SettlementBadge({ kind }: { kind: string }) {
  const cls =
    kind === "CREDIT"
      ? "bg-warning-bg text-warning border-warning/30"
      : kind === "DIGITAL"
        ? "bg-info-bg text-info border-info/30"
        : "bg-success-bg text-success border-success/30";
  const label = kind === "CREDIT" ? "Credit" : kind === "DIGITAL" ? "Digital" : "Cash";
  return (
    <span
      className={`inline-flex items-center rounded-control border px-2 py-0.5 text-[11px] font-semibold ${cls}`}
    >
      {label}
    </span>
  );
}

export function ErrorBanner({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div role="alert" className="rounded-card border border-danger/35 bg-danger-bg p-4 text-danger">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold">{title}</p>
            <p className="text-xs">{message}</p>
          </div>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-danger/40 bg-surface px-3 text-xs font-semibold text-foreground hover:bg-surface-muted"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function ModalShell({
  open,
  title,
  subtitle,
  onClose,
  children,
  maxWidth = "max-w-lg",
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-shell-title"
    >
      <div
        className={`flex max-h-[92svh] w-full ${maxWidth} flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-2xl`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h3 id="modal-shell-title" className="text-base font-semibold text-foreground">
              {title}
            </h3>
            {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-control text-muted-foreground hover:bg-surface-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

export function DrawerShell({
  open,
  title,
  subtitle,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="no-print fixed inset-0 z-50 flex justify-end bg-foreground/45" role="dialog" aria-modal="true">
      <div className="flex h-full w-full max-w-xl flex-col border-l border-border bg-surface shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-foreground">{title}</h3>
            {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details drawer"
            className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-control text-muted-foreground hover:bg-surface-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}
