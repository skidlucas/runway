import { Schema } from "effect"
import { Command, Router, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Dialog as KitDialog } from "effect/ui/kit"
import { GetAccounts } from "#data/queries"
import { AppRoute } from "#routes"
import { openEntry } from "./shell.ts"
import { applyTheme } from "./theme.ts"
import type { ThemePref } from "./theme.ts"
import { CommandList, dataOf, matchesSearch, showActive } from "./pickers.ts"
import type { CommandGroup } from "./pickers.ts"
import { Kbd } from "./ui.ts"


const Target = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("entry") }),
  Schema.Struct({ kind: Schema.Literal("go"), href: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("theme"), theme: Schema.Literals(["system", "light", "dark"]) }),
])
type Target = typeof Target.Type

const PaletteMessage = UiSchema.TaggedEnum({
  TypedQuery: { query: Schema.String },
  MovedActive: { index: Schema.Number },
  Picked: { target: Target },
  Closed: {},
})
type PaletteMessage = typeof PaletteMessage.Type

const ACTIONS: ReadonlyArray<{ readonly label: string; readonly keywords: string; readonly target: Target; readonly shortcut?: string }> = [
  { label: "Nouvelle opération", keywords: "ajouter transaction depense", target: { kind: "entry" }, shortcut: "N" },
  { label: "Gérer les comptes", keywords: "compte ajouter", target: { kind: "go", href: AppRoute.Accounts.href() } },
  { label: "Importer / exporter des données", keywords: "import export actual csv", target: { kind: "go", href: AppRoute.SettingsData.href() } },
  { label: "Règles de catégorisation", keywords: "regles automatique", target: { kind: "go", href: AppRoute.SettingsRules.href() } },
]

const PAGES: ReadonlyArray<readonly [string, string]> = [
  [AppRoute.Budget.href(), "Budget"],
  [AppRoute.Forecast.href(), "Prévision"],
  [AppRoute.Insights.href(), "Insights"],
  [AppRoute.Dashboard.href(), "Tableau de bord"],
  [AppRoute.Wealth.href(), "Patrimoine"],
  [AppRoute.Schedules.href(), "Échéances"],
  [AppRoute.Register.href({ params: { accountId: "all" } }), "Toutes les opérations"],
  [AppRoute.SettingsCategories.href(), "Catégories"],
  [AppRoute.SettingsPayees.href(), "Bénéficiaires"],
  [AppRoute.Settings.href(), "Réglages"],
]

const THEMES: ReadonlyArray<readonly [ThemePref, string, string]> = [
  ["system", "Thème système", "theme"],
  ["dark", "Thème sombre", "theme sombre"],
  ["light", "Thème clair", "theme clair"],
]

const itemClass =
  "flex cursor-default items-center gap-2 rounded-[6px] px-2.5 py-2 text-fg-2 data-[selected=true]:bg-hover data-[selected=true]:text-fg"

/** Goes anywhere and starts the common actions from the keyboard (⌘K). Mounted while open. */
export const CommandPalette = Html.component({
  name: "CommandPalette",
  model: Schema.Struct({ query: Schema.String, active: Schema.Number }),
  message: PaletteMessage,
  events: UiSchema.TaggedEnum({ Closed: {} }),
  queries: { accounts: { query: GetAccounts, args: () => ({}) } },
}).make({
  init: () => ({ query: "", active: 0 }),
  update: {
    TypedQuery: ($, { query }) => $.evolve({ query, active: 0 }),
    MovedActive: ($, { index }) => $.evolve({ active: index }).run(showActive("palette", index)),
    Picked: ($, { target }) => {
      const closed = $.emit({ _tag: "Closed" })
      switch (target.kind) {
        case "entry":
          return closed.run(openEntry())
        case "theme":
          return closed.run(applyTheme(target.theme))
        case "go": {
          const route = AppRoute.parse(target.href)
          return route._tag === "Some" ? closed.run(Router.push(AppRoute, route.value).pipe(Command.asNoop)) : closed
        }
      }
    },
    Closed: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h, model) => {
    const query = model.query
    const pick = (target: Target) => PaletteMessage.Picked({ target })
    const item = (key: string, label: string, keywords: string, target: Target, extra?: string) =>
      matchesSearch(`${label} ${keywords}`, query)
        ? [{ key, pick: pick(target), children: [h.span.class("flex-1").children(label), extra ? Kbd(h).children(extra) : null] }]
        : []
    const accounts = dataOf(h.queries.accounts) ?? []
    const groups: Array<CommandGroup<PaletteMessage>> = [
      { heading: "Actions", items: ACTIONS.flatMap((a) => item(a.label, a.label, a.keywords, a.target, a.shortcut)) },
      { heading: "Aller à", items: PAGES.flatMap(([href, label]) => item(href, label, "", { kind: "go", href })) },
      {
        heading: "Comptes",
        items: accounts.flatMap((a) => item(`account ${a.id}`, a.name, "", { kind: "go", href: AppRoute.Register.href({ params: { accountId: a.id } }) })),
      },
      { heading: "Thème", items: THEMES.flatMap(([theme, label, keywords]) => item(theme, label, keywords, { kind: "theme", theme })) },
    ].filter((g) => g.items.length > 0)
    return KitDialog(h, {
      key: "palette",
      props: { open: true },
      onEmit: { RequestedOpen: () => undefined, RequestedClose: () => PaletteMessage.Closed(), Settled: () => undefined },
      view: (dialog) =>
        (dialog.portal(h.div) ?? h.div.class("hidden")).children(
          dialog.backdrop(h.div.class("animate-fade fixed inset-0 z-50 bg-overlay")),
          dialog
            .popup(
              h.div.class(
                "animate-pop fixed left-1/2 top-[14vh] z-50 w-[calc(100vw-24px)] max-w-[560px] -translate-x-1/2 overflow-hidden rounded-[12px] border border-line-control bg-elevated shadow-[var(--shadow-modal)] outline-none",
              ),
            )
            .children(
              dialog.title(h.h2.class("sr-only")).children("Palette de commandes"),
              dialog.description(h.p.class("sr-only")).children("Naviguer et lancer des actions"),
              CommandList(h, {
                id: "palette",
                query,
                onQuery: (query) => PaletteMessage.TypedQuery({ query }),
                active: model.active,
                onActive: (index) => PaletteMessage.MovedActive({ index }),
                placeholder: "Aller à, créer, chercher…",
                groups,
                class:
                  "[&>input]:h-12 [&>input]:px-4 [&>input]:text-[14px] [&_[role=listbox]]:max-h-[380px] [&_[role=listbox]]:p-1.5 [&_[role=option]]:px-2.5 [&_[role=option]]:py-2",
              }),
            ),
        ),
    })
  },
})

export { itemClass }
