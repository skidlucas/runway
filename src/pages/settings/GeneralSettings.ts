import { Effect, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { Command, Component, UiSchema, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import { AppContext } from "#components/app-context"
import { Dialog } from "#components/overlays"
import { dataOf } from "#components/pickers"
import { PageHeader } from "#components/shell"
import { ThemeControl } from "#components/theme-control"
import { showFailure } from "#components/toast"
import { Button, Chip } from "#components/ui"
import { GetAiStatus } from "#data/queries"

/**
 * Ends the session on this device, or on every device. The page then reloads on the login screen,
 * which drops everything the app had loaded.
 */
class SignOut extends Command.Service<SignOut>()("settings/SignOut", {
  args: { everywhere: Schema.Boolean },
  error: Schema.String,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient
      return ({ everywhere }) =>
        HttpClientRequest.post(everywhere ? "/auth/logout-everywhere" : "/auth/logout").pipe(
          http.execute,
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.andThen(Effect.sync(() => window.location.assign("/login"))),
          Effect.andThen(Effect.never),
          Effect.mapError(() => "Connexion au serveur impossible"),
        )
    }),
  )
}

const Message = UiSchema.TaggedEnum({
  SignedOut: { everywhere: Schema.Boolean },
  Failed: { message: Schema.String },
  AskedEverywhere: {},
  ClosedEverywhere: {},
})

const row = <M, R>(h: Html.H<M>, title: string, hint: string, control: View.Input<M, R>) =>
  h.div
    .class("flex items-center justify-between gap-6 border-b border-line-subtle py-4 max-md:flex-col max-md:items-start max-md:gap-2")
    .children(
      h.div.class("flex flex-col gap-0.5").children(h.span.class("font-medium").children(title), h.span.class("text-[12px] text-faint").children(hint)),
      control,
    )

const GeneralSettingsNoDeps = Html.component({
  name: "GeneralSettings",
  model: Schema.Struct({ confirming: Schema.Boolean }),
  message: Message,
  reads: { app: AppContext },
  queries: { ai: { query: GetAiStatus, args: () => ({}) } },
}).make({
  init: () => ({ confirming: false }),
  update: {
    SignedOut: ($, { everywhere }) =>
      $.run(SignOut.make({ everywhere }).pipe(Command.match({ onSuccess: () => Component.noop, onFailure: (message) => Message.Failed({ message }) }))),
    Failed: ($, { message }) => $.run(showFailure(message)),
    AskedEverywhere: ($) => $.evolve({ confirming: true }),
    ClosedEverywhere: ($) => $.evolve({ confirming: false }),
  },
  view: (h, m) => {
    const ai = dataOf(h.queries.ai)
    return h.div.class("contents").children(
      // On a phone, the "Plus" tab leads here by the name "Réglages".
      PageHeader(h, { title: "Réglages", ...(h.reads.app.mobile ? {} : { crumb: "Général" }), fromMore: true }),
      h.div.class("flex max-w-[760px] flex-col px-8 py-4 max-md:px-5").children(
        // On a phone, the "Plus" tab has it.
        h.div
          .class("max-md:hidden")
          .children(row(h, "Thème", "Sombre par défaut sur ordinateur ; « Système » suit le réglage de l'appareil.", ThemeControl(h, { key: "theme" }))),
        row(
          h,
          "Intelligence artificielle",
          "Lit les factures, propose des catégories et analyse tes dépenses. Le fournisseur se choisit dans la configuration du serveur.",
          h.div
            .class("flex flex-wrap gap-2")
            .children(
              ai
                ? [
                    Chip(h, ai.analysis ? "positive" : "warning").children(
                      `${ai.provider === "anthropic" ? "Anthropic" : "OpenAI"}${ai.model ? ` · ${ai.model}` : " · clé manquante"}`,
                    ),
                    Chip(h, ai.classification ? "positive" : "warning").children(
                      `Catégorisation ${ai.classification === "jev" ? "· Jev" : ai.classification === "llm" ? "· modèle de langage" : "· inactive"}`,
                    ),
                  ]
                : null,
            ),
        ),
        row(
          h,
          "Session",
          "Ferme la session sur cet appareil.",
          Button(h, { loading: h.isRunning(SignOut) && !m.confirming })
            .on("click", Message.SignedOut({ everywhere: false }))
            .children("Se déconnecter"),
        ),
        row(
          h,
          "Tous les appareils",
          "Ferme toutes les sessions ouvertes, y compris celle-ci, par exemple après la perte d'un téléphone.",
          Button(h, { variant: "danger" }).on("click", Message.AskedEverywhere()).children("Se déconnecter de tous les appareils"),
        ),
      ),
      m.confirming
        ? Dialog(h, {
            key: "everywhere",
            open: true,
            onClose: Message.ClosedEverywhere(),
            title: "Se déconnecter de tous les appareils",
            description: "Chaque appareil devra saisir de nouveau le mot de passe, celui-ci compris.",
            width: 420,
            footer: [
              Button(h, { variant: "ghost" }).on("click", Message.ClosedEverywhere()).children("Annuler"),
              Button(h, { variant: "danger", loading: h.isRunning(SignOut) })
                .on("click", Message.SignedOut({ everywhere: true }))
                .children("Tout déconnecter"),
            ],
          })
        : null,
    )
  },
})

export const GeneralSettings = GeneralSettingsNoDeps.pipe(Component.provide(SignOut.layer))
