/// <reference types="effect/ui/html/HtmlServerViteDocument" />
import { Context, Effect, Layer, Option, Scope } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { RpcSerialization } from "effect/rpc"
import { Router } from "effect/ui"
import { HtmlServer } from "effect/ui/html"
import { document } from "virtual:effect/ui/document"
import { App } from "./App.ts"
import { DEFAULT_TIME_ZONE, todayIn } from "./domain/dates.ts"
import { AppRoute } from "./routes.ts"
import { ApiRoutes, InProcessHttpClient, signedIn } from "./server/http.ts"

const MOBILE_AGENT = /Mobi|Android|iPhone/i

const redirect = (location: string) => HttpServerResponse.redirect(location, { status: 307 })

/**
 * Renders the page at the request's URL, after the same redirects as before: `/` and the login
 * page lead to the budget once signed in, every other page to the login page until then. The
 * render's queries run with no session of their own, so the check has to come first.
 */
const Pages = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const services = Context.omit(Scope.Scope)(yield* Effect.context<Layer.Success<typeof InProcessHttpClient> | RpcSerialization.RpcSerialization>())
    yield* router.add("GET", "*", (request) =>
      Effect.gen(function* () {
        const resolved = AppRoute.resolve(request.url)
        if (Option.isNone(resolved)) return HttpServerResponse.text("Not found", { status: 404 })
        const { invalid, notFound, redirected, route } = resolved.value
        if (redirected || invalid.length > 0) {
          return HttpServerResponse.redirect(AppRoute.print(route), { status: invalid.length > 0 ? 302 : 301 })
        }
        const authed = yield* signedIn(request)
        if (route._tag === "Index") return redirect(authed ? AppRoute.Budget.href() : AppRoute.Login.href())
        if (route._tag === "Login" ? authed : !authed) return redirect(authed ? AppRoute.Budget.href() : AppRoute.Login.href())
        // Workers run in UTC: the page renders with the default zone's today, and the browser then
        // moves to its own. The screen size is guessed from the user agent so phones get their
        // layout from the first paint.
        const props = Effect.map(Router.props(AppRoute), ({ route }) => ({
          route,
          mobile: MOBILE_AGENT.test(request.headers["user-agent"] ?? ""),
          today: todayIn(DEFAULT_TIME_ZONE),
        }))
        const rendered = yield* HtmlServer.renderToHtml(App, props, { budget: "1 second" }).pipe(
          Effect.provide(Router.static({ routes: AppRoute, url: request.url })),
          Effect.provideContext(services as Context.Context<never>),
        )
        return HttpServerResponse.text(document(rendered), { status: notFound ? 404 : 200, contentType: "text/html" })
      }),
    )
  }),
).pipe(Layer.provide([InProcessHttpClient, RpcSerialization.layerJson]))

export default Layer.mergeAll(ApiRoutes, Pages)

export const prerender: ReadonlyArray<string> = []
