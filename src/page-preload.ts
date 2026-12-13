import { Option } from "effect"
import { preloadPage } from "#pages/Pages"
import { AppRoute } from "#routes"

/**
 * The code of the page in the address bar, requested as soon as the routes are known: imported
 * first by the client's entry, it downloads while the rest of the app's modules run.
 */
export const currentPage: Promise<void> = Option.match(AppRoute.parse(window.location.pathname + window.location.search), {
  onNone: () => Promise.resolve(),
  onSome: preloadPage,
})
