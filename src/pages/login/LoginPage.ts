import { Effect, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { Command, Component, Router, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Logo } from "#components/Logo"
import { Button, Input } from "#components/ui"
import { AppRoute } from "#routes"

export const LoginPageMessage = UiSchema.TaggedEnum({
  UpdatedPassword: { password: Schema.String },
  SubmittedLoginForm: {},
  SucceededSubmitLogin: {},
  FailedSubmitLogin: { reason: Schema.String },
})

const LoginAnswer = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true) }),
  Schema.Struct({ ok: Schema.Literal(false), error: Schema.String }),
])

export class SubmitLogin extends Command.Service<SubmitLogin>()("login/SubmitLogin", {
  args: { password: Schema.String },
  success: LoginPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient
      return ({ password }) =>
        HttpClientRequest.post("/auth/login").pipe(
          HttpClientRequest.bodyJsonUnsafe({ password }),
          http.execute,
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.flatMap(HttpClientResponse.schemaBodyJson(LoginAnswer)),
          Effect.match({
            onSuccess: (answer) =>
              answer.ok ? LoginPageMessage.SucceededSubmitLogin() : LoginPageMessage.FailedSubmitLogin({ reason: answer.error }),
            onFailure: () => LoginPageMessage.FailedSubmitLogin({ reason: "Connexion impossible. Vérifie ta connexion et réessaie." }),
          }),
        )
    }),
  )
}

const AppNavigation = Router.navigable(AppRoute)

export const LoginPageNoDeps = Html.component({
  name: "LoginPage",
  model: Schema.Struct({ password: Schema.String, error: Schema.NullOr(Schema.String) }),
  message: LoginPageMessage,
}).make({
  init: () => ({ password: "", error: null }),
  update: {
    UpdatedPassword: ($, { password }) => $.evolve({ password }),
    SubmittedLoginForm: ($) => $.evolve({ error: null }).run(SubmitLogin.make({ password: $.model.password })),
    SucceededSubmitLogin: ($) => $.run(AppNavigation.Budget.push().pipe(Command.asNoop)),
    FailedSubmitLogin: ($, { reason }) => $.evolve({ error: reason }),
  },
  view: (h, model) =>
    h.main.class("flex min-h-dvh items-center justify-center px-5").children(
      h.form
        .class("flex w-full max-w-[320px] flex-col gap-6")
        .on("submit", LoginPageMessage.SubmittedLoginForm())
        .children(
          Logo(h, { size: "lg" }),
          h.h1.class("sr-only").children("Connexion à runway"),
          h.div.class("flex flex-col gap-2").children(
            h.label.attr("for", "password").class("text-[12px] text-muted").children("Mot de passe"),
            Input(h, "h-10")
              .attrs({
                id: "password",
                type: "password",
                autofocus: "",
                autocomplete: "current-password",
                maxlength: "256",
                ...(model.error !== null ? { "aria-invalid": "true", "aria-describedby": "password-error" } : {}),
              })
              .value(model.password)
              .on("input", ({ value }) => LoginPageMessage.UpdatedPassword({ password: value })),
            model.error !== null && h.p.attrs({ id: "password-error", role: "alert" }).class("text-[12px] text-negative").children(model.error),
          ),
          Button(h, { type: "submit", variant: "primary", size: "lg", loading: h.isRunning(SubmitLogin) }).children("Entrer"),
        ),
    ),
})

export const LoginPage = LoginPageNoDeps.pipe(Component.provide(SubmitLogin.layer))
