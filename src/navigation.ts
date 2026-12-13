import { Router } from "effect/ui"
import { AppRoute } from "./routes.ts"

/** The app's routes, each with `push` and `replace` Commands to navigate to it. */
export const AppNavigation = Router.navigable(AppRoute)
