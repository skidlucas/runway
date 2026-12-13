import { tabOf } from "#components/shell"
import { AppRoute } from "#routes"

/** Read by the CSS animations of `app.css`, through `:active-view-transition-type()`. */
type PageTransition = "tab" | "push" | "back"

// Back and forward come from the browser: on iOS the swipe-back gesture already slides the page,
// and animating it again on top makes it jump.
let fromHistory = false
if (typeof window !== "undefined") window.addEventListener("popstate", () => (fromHistory = true))

/** 0 on a tab's own page, then one level per path segment: /accounts → /accounts/:id goes one deeper. */
const depth = (route: AppRoute) => {
  const path = AppRoute.printPath(route)
  return tabOf(route)?.href === path ? 0 : path.split("/").filter(Boolean).length
}

/**
 * Mobile only: tabs cross-fade, a page opened from another slides in from the right. None when
 * only the search changes, such as a search typed in a register, or where the browser cannot
 * tell the kinds of transition apart.
 */
export const pageTransition = (from: AppRoute, to: AppRoute, mobile: boolean): PageTransition | null => {
  const popped = fromHistory
  fromHistory = false
  if (popped || !mobile || AppRoute.printPath(from) === AppRoute.printPath(to)) return null
  if (typeof CSS === "undefined" || !CSS.supports("selector(:active-view-transition-type(a))")) return null
  if (tabOf(from) !== tabOf(to)) return "tab"
  const delta = depth(to) - depth(from)
  return delta > 0 ? "push" : delta < 0 ? "back" : "tab"
}
