import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { cx } from "#components/ui"
import { AppRoute } from "#routes"

type SettingsRoute = "Settings" | "SettingsCategories" | "SettingsRules" | "SettingsPayees" | "SettingsData"

const NAV: ReadonlyArray<{ readonly route: SettingsRoute; readonly href: string; readonly label: string }> = [
  { route: "Settings", href: AppRoute.Settings.href(), label: "Général" },
  { route: "SettingsCategories", href: AppRoute.SettingsCategories.href(), label: "Catégories" },
  { route: "SettingsRules", href: AppRoute.SettingsRules.href(), label: "Règles" },
  { route: "SettingsPayees", href: AppRoute.SettingsPayees.href(), label: "Bénéficiaires" },
  { route: "SettingsData", href: AppRoute.SettingsData.href(), label: "Données" },
]

/** The settings pages, beside their menu (above it on a phone). */
export const SettingsLayout = <M, R>(h: Html.H<M>, current: SettingsRoute, page: View.Input<M, R>) =>
  h.div.class("grid min-h-0 flex-1 grid-cols-[180px_minmax(0,1fr)] max-md:grid-cols-1").children(
    h.nav
      .attr("aria-label", "Réglages")
      .class(
        "sticky top-0 flex h-dvh flex-col gap-px border-r border-line px-2.5 py-3 max-md:static max-md:h-auto max-md:flex-row max-md:overflow-x-auto max-md:border-r-0 max-md:border-b max-md:py-1.5",
      )
      .children(
        h.span.class("px-2 pb-2 pt-1 text-[11px] font-medium text-faint max-md:hidden").children("Réglages"),
        NAV.map((item) =>
          h.a
            .key(item.route)
            .attrs({ href: item.href, ...(item.route === current ? { "aria-current": "page" } : {}) })
            .class(
              cx(
                "whitespace-nowrap rounded-[6px] px-2 py-1.5 max-md:flex max-md:h-[44px] max-md:items-center",
                item.route === current ? "bg-active font-medium text-fg" : "text-fg-3 hover:bg-hover hover:text-fg",
              ),
            )
            .children(item.label),
        ),
      ),
    h.div.class("flex min-w-0 flex-col").children(page),
  )
