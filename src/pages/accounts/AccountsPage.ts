import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component } from "effect/ui"
import { Html } from "effect/ui/html"
import { GetAccounts } from "#accounts/queries/GetAccounts"
import { formatMoney } from "#domain/money"
import { AppRoute } from "#routes"

export const AccountsPageNoDeps = Html.component({
  name: "AccountsPage",
  model: Schema.Null,
  message: Schema.Never,
  queries: { accounts: { query: GetAccounts, args: () => ({}) } },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.section.class("p-6").children(
      h.h1.class("text-[20px] font-semibold").children("Comptes"),
      AsyncResult.match(h.queries.accounts, {
        onInitial: () => h.p("Chargement…"),
        onFailure: () => h.p.attr("role", "alert").children("Impossible de charger les comptes."),
        onSuccess: ({ value }) =>
          h.ul(
            value.map((account) =>
              h.li.key(account.id).children(
                h.a
                  .attr("href", AppRoute.Register.href({ params: { accountId: account.id } }))
                  .children(`${account.name} · ${account.transactionCount} opérations`),
                " ",
                h.span.class("num").children(formatMoney(account.balance)),
              ),
            ),
          ),
      }),
    ),
})

export const AccountsPage = AccountsPageNoDeps.pipe(Component.provide(GetAccounts.live))
