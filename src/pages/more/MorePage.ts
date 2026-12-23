import type { Html } from "effect/ui/html"
import { ChartColumn, ChevronRight, Database, Gem, Landmark, LayoutDashboard, ListChecks, Settings, Tags, Users } from "#components/icons"
import { PageHeader } from "#components/shell"
import { ThemeControl } from "#components/theme-control"
import { cx, Icon } from "#components/ui"
import { AppRoute } from "#routes"

const LINKS = [
  { href: AppRoute.Accounts.href(), label: "Tous les comptes", icon: Landmark },
  { href: AppRoute.Insights.href(), label: "Insights", icon: ChartColumn },
  { href: AppRoute.Dashboard.href({ search: {} }), label: "Tableau de bord", icon: LayoutDashboard },
  { href: AppRoute.Wealth.href({ search: {} }), label: "Patrimoine", icon: Gem },
  { href: AppRoute.SettingsCategories.href(), label: "Catégories", icon: Tags },
  { href: AppRoute.SettingsRules.href(), label: "Règles", icon: ListChecks },
  { href: AppRoute.SettingsPayees.href(), label: "Bénéficiaires", icon: Users },
  { href: AppRoute.SettingsData.href(), label: "Import / export", icon: Database },
  { href: AppRoute.Settings.href(), label: "Réglages", icon: Settings },
]

/** The phone's "Plus" tab: the pages the tab bar has no room for, and the theme. */
export const MorePage = <M>(h: Html.H<M>) =>
  h.div.class("contents").children(
    PageHeader(h, { title: "Plus" }),
    h.div.class("mx-5 mt-2 overflow-hidden rounded-[12px] border border-line").children(
      LINKS.map((link, i) =>
        h.a
          .key(link.href)
          .attr("href", link.href)
          .class(cx("flex items-center gap-3 px-4 py-3.5", i > 0 && "border-t border-line"))
          .children(
            Icon(h, link.icon, { size: 20, class: "text-muted" }),
            h.span.class("flex-1").children(link.label),
            Icon(h, ChevronRight, { size: 16, class: "text-faint" }),
          ),
      ),
    ),
    h.div.class("mx-5 mt-6 flex flex-col gap-2").children(h.span.class("text-[13px] text-muted").children("Thème"), ThemeControl(h, { key: "theme" })),
  )
