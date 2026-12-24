import { currentPage } from "./page-preload.ts"
import { Effect, Layer } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"
import { RpcSerialization } from "effect/rpc"
import { Router } from "effect/ui"
import { BrowserRouter, HtmlHydrate } from "effect/ui/html"
import { App } from "./App.ts"
import { RpcConnect } from "./data/Api.ts"
import { preloadPages } from "./pages/Pages.ts"
import { DEFAULT_TIME_ZONE, todayIn } from "./domain/dates.ts"
import { AppRoute } from "./routes.ts"

// A session that ended meanwhile (signed out everywhere, password changed) shows up as an RPC
// refused with 401: the browser goes back to the login page.
const SignedInHttpClient = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(
    HttpClient.HttpClient,
    HttpClient.tap((response) =>
      Effect.sync(() => {
        if (response.status === 401 && window.location.pathname !== "/login") window.location.assign("/login")
      }),
    ),
  ),
).pipe(Layer.provide(FetchHttpClient.layer))

const state = JSON.parse(document.getElementById("state")?.textContent ?? "{}")

const Main = Layer.effectDiscard(
  Effect.gen(function* () {
    const props = Effect.map(Router.props(AppRoute), ({ route }) => ({
      route,
      mobile: /Mobi|Android|iPhone/i.test(navigator.userAgent),
      today: todayIn(DEFAULT_TIME_ZONE),
    }))
    yield* Effect.promise(() => currentPage)
    const root = yield* HtmlHydrate.hydrateEffect(App, props, document.getElementById("app")!, state, {
      // A page opened again shows what it had while it refreshes, instead of starting empty: the
      // installed app often comes back after hours in the background.
      query: { idleTimeToLive: "12 hours" },
    })
    yield* root.adopted
    // End-to-end tests wait for this flag: a click landing before the page adopted its server
    // markup is lost.
    document.documentElement.dataset.hydrated = "true"
    // The other pages load a second later, once this one's own requests are done.
    setTimeout(preloadPages, 1000)
  }),
).pipe(
  Layer.provide([
    BrowserRouter.layer({ routes: AppRoute }),
    SignedInHttpClient,
    RpcConnect.http.pipe(Layer.provide([SignedInHttpClient, RpcSerialization.layerJson])),
  ]),
)

Layer.launch(Main).pipe(Effect.runFork)
