"use client";

export function MicShortcutHint({
  active,
  compact = false,
  className = "",
}: {
  active: boolean;
  compact?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`desktop-shortcut-hint hidden md:inline-flex items-center gap-1 text-muted-foreground ${
        compact ? "text-[10px]" : "text-[11px]"
      } ${className}`.trim()}
    >
      {"Press "}
      <kbd
        className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-foreground ${
          active
            ? "border-foreground/35 bg-primary/35"
            : "border-control-border bg-surface-muted"
        }`}
      >
        F8
      </kbd>
      {` to ${active ? "stop" : "start"} listening`}
    </span>
  );
}
