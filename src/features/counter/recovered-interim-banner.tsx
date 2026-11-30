"use client";

interface RecoveredInterimBannerProps {
  transcript: string | null | undefined;
  disabled?: boolean;
  onConfirm?: () => void;
  onDismiss?: () => void;
  compact?: boolean;
}

/**
 * Displays stalled/unfinalized interim speech without auto-executing it, requiring
 * explicit operator confirmation before dispatching any cart or checkout command.
 */
export function RecoveredInterimBanner({
  transcript,
  disabled = false,
  onConfirm,
  onDismiss,
  compact = false,
}: RecoveredInterimBannerProps) {
  if (!transcript || !onConfirm || !onDismiss) return null;

  return (
    <div
      role="region"
      aria-label="Unfinalized speech recovery"
      className={`space-y-1.5 rounded-control border border-[#D97706]/45 bg-warning-bg ${
        compact ? "p-2.5 text-[11px]" : "p-3 text-xs"
      }`}
    >
      <p className="font-semibold text-warning">
        Unfinalized speech (not applied):{" "}
        <span className="font-normal text-foreground">&ldquo;{transcript}&rdquo;</span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={onConfirm}
          className="min-h-8 rounded-control bg-primary px-2.5 text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
        >
          Confirm &amp; run
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-8 rounded-control border border-control-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-muted"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
