import type { PropsWithChildren } from "react";

export const KEYBOARD_SHORTCUTS_HELP_EVENT = "keyboard-shortcuts-help";
export const isMac = navigator.platform.toUpperCase().indexOf("MAC") >= 0;

// Global browser-conflicting shortcuts are intentionally disabled.
export const SHORTCUTS: Record<
  string,
  { translationKey: string; action: () => void }
> = {};

export function initKeyboardShortcuts() {
  return () => {};
}

export function KeyboardShortcutWrapper({ children }: PropsWithChildren) {
  return children;
}
