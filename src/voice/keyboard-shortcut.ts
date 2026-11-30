export const MIC_TOGGLE_SHORTCUT_KEY = "F8";

export interface KeyboardShortcutEventLike {
  key: string;
  repeat?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  defaultPrevented?: boolean;
  preventDefault?: () => void;
}

/**
 * Returns true only for an unmodified, non-repeated F8 keydown outside IME composition.
 */
export function isMicToggleShortcutEvent(event: KeyboardShortcutEventLike): boolean {
  if (event.defaultPrevented) return false;
  if (event.key !== MIC_TOGGLE_SHORTCUT_KEY) return false;
  if (event.repeat) return false;
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return false;
  if (event.isComposing || event.keyCode === 229) return false;
  return true;
}

export interface ShortcutTarget {
  addEventListener(type: "keydown", listener: (event: KeyboardEvent) => void): void;
  removeEventListener(type: "keydown", listener: (event: KeyboardEvent) => void): void;
}

/**
 * Attaches a single application-scoped F8 keydown toggle listener and returns a cleanup disposer.
 */
export function attachMicToggleShortcut(
  target: ShortcutTarget,
  onToggle: () => void,
): () => void {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (!isMicToggleShortcutEvent(event)) return;
    event.preventDefault();
    onToggle();
  };
  target.addEventListener("keydown", handleKeyDown);
  return () => {
    target.removeEventListener("keydown", handleKeyDown);
  };
}
