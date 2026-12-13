/**
 * A single-key shortcut is ignored while the user types, holds a modifier, or has a dialog, menu or
 * popover open: arrows and letters belong to it, not to the page behind.
 */
export const shortcutBlocked = (key: { readonly editable: boolean; readonly ctrl: boolean; readonly meta: boolean; readonly alt: boolean }) =>
  key.editable ||
  key.ctrl ||
  key.meta ||
  key.alt ||
  // A closed dialog keeps its popup in the page, inside a hidden wrapper: only a displayed one counts.
  [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="menu"], [role="listbox"]')].some((el) => el.checkVisibility())
