import { Effect, Schema } from "effect"
import { Command } from "effect/ui"

export const ThemePref = Schema.Literals(["system", "light", "dark"])
export type ThemePref = typeof ThemePref.Type

const KEY = "runway-theme"

export const readTheme = (): ThemePref => {
  try {
    const value = localStorage.getItem(KEY)
    return value === "light" || value === "dark" ? value : "system"
  } catch {
    return "system"
  }
}

/** The browser bar (theme-color) takes the page background of the theme in use. */
const syncThemeColor = () => {
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim()
  if (bg) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg)
}

const apply = (pref: ThemePref, save: boolean) => {
  if (save)
    try {
      localStorage.setItem(KEY, pref)
    } catch {}
  const dark = pref === "dark" || (pref === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches)
  document.documentElement.dataset.theme = dark ? "dark" : "light"
  syncThemeColor()
}

const ApplyTheme = Command.make("components/ApplyTheme", { args: { pref: ThemePref } }, ({ pref }) => Effect.sync(() => apply(pref, true)))

/** Saves the theme and shows it at once. */
export const applyTheme = (pref: ThemePref) => ApplyTheme.make({ pref }).pipe(Command.asNoop)

const FollowSystemTheme = Command.make("components/FollowSystemTheme", {}, () =>
  Effect.sync(() => {
    if (readTheme() === "system") apply("system", false)
    else syncThemeColor()
  }),
)

/** After the system switched between light and dark: follows it, unless a theme was chosen. */
export const followSystemTheme = () => FollowSystemTheme.make({}).pipe(Command.asNoop)
