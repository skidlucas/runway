import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { CreateAccountDialog } from "#components/account-dialogs"
import { AppContext } from "#components/app-context"
import { ArrowDown, ArrowUp, ChevronRight, Plus } from "#components/icons"
import { PageHeader } from "#components/shell"
import { BigMoney, Button, cx, EmptyState, ErrorState, Icon, IconButton, Money, revealOnHover, SkeletonRows, touchHitArea } from "#components/ui"
import { fire, RefreshData, ReorderAccounts } from "#data/commands"
import { GetAccounts } from "#data/queries"
import type { AccountItem } from "#data/types"
import { formatDayLong } from "#domain/dates"
import { count } from "#domain/text"
import { AppNavigation } from "#navigation"
import { AppRoute } from "#routes"

const AccountsMessage = UiSchema.TaggedEnum({
  ClickedAdd: {},
  ClosedCreate: {},
  Created: { id: Schema.String },
  Reordered: { ids: Schema.Array(Schema.String) },
  ToggledReordering: {},
  Retried: {},
})
type AccountsMessage = typeof AccountsMessage.Type

/** Every account in its section, with the reordering buttons; `?new=true` opens the new account dialog. */
export const AccountsPage = Html.component({
  name: "AccountsPage",
  props: Schema.Struct({ creating: Schema.Boolean }),
  /** On a phone, the arrows show only once asked for. */
  model: Schema.Struct({ reordering: Schema.Boolean }),
  message: AccountsMessage,
  reads: { app: AppContext },
  queries: { accounts: { query: GetAccounts, args: () => ({}) } },
}).make({
  init: () => ({ reordering: false }),
  update: {
    ClickedAdd: ($) => $.run(AppNavigation.Accounts.push({ search: { new: true } }).pipe(Command.asNoop)),
    ClosedCreate: ($) => $.run(AppNavigation.Accounts.push().pipe(Command.asNoop)),
    Created: ($, { id }) => $.run(AppNavigation.Register.push({ params: { accountId: id } }).pipe(Command.asNoop)),
    Reordered: ($, { ids }) => $.run(fire(ReorderAccounts.make({ ids }))),
    ToggledReordering: ($) => $.evolve({ reordering: !$.model.reordering }),
    Retried: ($) => $.run(RefreshData.make({ kinds: ["accounts"] })),
  },
  view: (h, m) => {
    const addButton = (variant: "primary" | "secondary") =>
      Button(h, { variant, ...(variant === "secondary" ? { icon: Plus } : {}) })
        .attr("aria-label", "Ajouter un compte")
        .on("click", AccountsMessage.ClickedAdd())
        .children(h.span.children("Ajouter", h.span.class("max-[22.5rem]:hidden").children(" un compte")))
    return h.div.class("contents").children(
      PageHeader(h, { title: "Comptes", fromMore: true, right: addButton("secondary") }),
      AsyncResult.match(h.queries.accounts, {
        onInitial: () => SkeletonRows(h, { rows: 5, height: 46 }),
        onFailure: () => ErrorState(h, { onRetry: AccountsMessage.Retried(), class: "px-5 py-4" }),
        onSuccess: ({ value: list }) =>
          list.length === 0
            ? EmptyState(h, { title: "Aucun compte pour l'instant.", action: addButton("primary") })
            : accountList(h, list, !h.reads.app.mobile || m.reordering),
      }),
      h.props.creating
        ? CreateAccountDialog(h, {
            key: "create-account",
            props: { today: h.reads.app.today },
            onEmit: (event) => (event._tag === "Created" ? AccountsMessage.Created({ id: event.id }) : AccountsMessage.ClosedCreate()),
          })
        : null,
    )
  },
})

const accountList = (h: Html.H<AccountsMessage>, list: ReadonlyArray<AccountItem>, arrows: boolean) => {
  const sections: ReadonlyArray<readonly [string, ReadonlyArray<AccountItem>]> = [
    ["Budget", list.filter((a) => !a.offBudget && !a.closed)],
    ["Hors budget", list.filter((a) => a.offBudget && !a.closed)],
    ["Clôturés", list.filter((a) => a.closed)],
  ]
  const total = list.filter((a) => !a.closed).reduce((sum, a) => sum + a.balance, 0)
  const moved = (section: number, index: number, delta: number) => {
    const next = sections.map(([, items]) => [...items])
    const items = next[section]!
    const [account] = items.splice(index, 1)
    items.splice(index + delta, 0, account!)
    return AccountsMessage.Reordered({ ids: next.flat().map((a) => a.id) })
  }
  return h.div.class("flex max-w-[960px] flex-col").children(
    h.div
      .class("flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-4 md:pr-[calc(5.25rem+14px)]")
      .children(h.span.class("text-muted").children("Total des comptes ouverts"), BigMoney(h, total, "text-[32px] max-md:text-[40px]")),
    h.a
      .attr("href", AppRoute.Register.href({ params: { accountId: "all" } }))
      .class("flex items-center justify-between border-y border-line py-3 pl-5 pr-[4.5rem] hover:bg-hover max-md:min-h-[48px] max-md:pr-5")
      .children(h.span("Toutes les opérations"), Icon(h, ChevronRight, { size: 14, class: "text-faint" })),
    h.button
      .attr("type", "button")
      .class("mr-5 mt-3 self-end text-[13px] text-accent-fg md:hidden", touchHitArea)
      .on("click", AccountsMessage.ToggledReordering())
      .children(arrows ? "Terminé" : "Réordonner"),
    sections.map(([title, items], si) =>
      items.length === 0
        ? null
        : h.section
            .key(title)
            .attr("aria-label", title)
            .class("mt-4")
            .children(
              h.div.class("px-5 pb-1.5 text-[12px] text-faint").children(title),
              items.map((a, i) =>
                h.div
                  .key(a.id)
                  .attr("data-testid", "account-row")
                  .class("group flex items-center border-b border-line-subtle hover:bg-hover md:pr-3", arrows && "max-md:pr-3")
                  .children(
                    h.a
                      .attr("href", AppRoute.Register.href({ params: { accountId: a.id } }))
                      .class("flex h-[46px] min-w-0 flex-1 items-center gap-3 pl-5 pr-2 max-md:h-[58px] max-md:pr-5")
                      .children(
                        h.span
                          .class("flex min-w-0 flex-1 flex-col")
                          .children(
                            h.span.class(cx("truncate font-medium", a.closed && "text-faint")).children(a.name),
                            h.span
                              .class("text-[12px] text-faint")
                              .children(
                                count(a.transactionCount, "opération") + (a.lastReconciledAt ? ` · rapproché le ${formatDayLong(a.lastReconciledAt)}` : ""),
                              ),
                          ),
                        Money(h, a.balance, { class: cx("text-[13px]", a.balance < 0 && "text-negative") }),
                        Icon(h, ChevronRight, { size: 14, class: "text-faint" }),
                      ),
                    h.span
                      .class(cx("flex items-center gap-1 max-md:gap-[22px]", revealOnHover, !arrows && "hidden"))
                      .children(
                        IconButton(h, { label: "Monter", icon: ArrowUp, size: "sm", disabled: i === 0 }).on("click", moved(si, i, -1)),
                        IconButton(h, { label: "Descendre", icon: ArrowDown, size: "sm", disabled: i === items.length - 1 }).on("click", moved(si, i, 1)),
                      ),
                  ),
              ),
            ),
    ),
  )
}
