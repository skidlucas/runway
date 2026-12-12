import { Effect, Layer } from "effect"
import { HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { RpcSerialization, RpcServer } from "effect/rpc"
import { Schema } from "effect"
import { loadEnv } from "./env.ts"
import { AppHandlers, AppRpcs } from "./rpc-server.ts"
import { runApp } from "./runtime.ts"
import type { CookieWrite } from "./sealed-session.ts"
import { clientKey, LoginGuard } from "./services/login-guard.ts"
import { appSession, currentEpoch, isAuthed, passwordKey, passwordMatches, revokeAllSessions } from "./session.ts"

export const requestUrl = (request: HttpServerRequest.HttpServerRequest): URL =>
  URL.canParse(request.originalUrl) ? new URL(request.originalUrl) : new URL(request.url, `http://${request.headers.host ?? "localhost"}`)

/** Same rules as TanStack Start's CSRF check on its server functions, which this replaces. */
export const isSameOrigin = (request: HttpServerRequest.HttpServerRequest): boolean => {
  const origin = requestUrl(request).origin
  const site = request.headers["sec-fetch-site"]
  if (site !== undefined) return site === "same-origin"
  const from = request.headers["origin"]
  if (from !== undefined) return from === origin
  const referer = request.headers["referer"]
  if (referer !== undefined) return URL.canParse(referer) && new URL(referer).origin === origin
  return false
}

const securityHeaders = HttpRouter.middleware(
  (app) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      yield* Effect.promise(loadEnv)
      const response = yield* app
      return HttpServerResponse.setHeaders(response, {
        "x-frame-options": "DENY",
        "content-security-policy": "frame-ancestors 'none'",
        "x-content-type-options": "nosniff",
        "referrer-policy": "same-origin",
        ...(requestUrl(request).protocol === "https:" ? { "strict-transport-security": "max-age=31536000" } : {}),
      })
    }),
  { global: true },
)

const forbidden = HttpServerResponse.text("Forbidden", { status: 403 })

const withCookies = (response: HttpServerResponse.HttpServerResponse, writes: ReadonlyArray<CookieWrite>) =>
  writes.reduce((res, { name, value, options }) => HttpServerResponse.setCookieUnsafe(res, name, value, options), response)

/** Whether the request carries a session cookie that is still signed in. */
export const signedIn = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.promise(async () => isAuthed((await appSession(request.headers.cookie)).data))

/**
 * The RPC endpoint, with a server per request: workerd refuses I/O started by one request
 * from another, and a server shared by the isolate would run every call in the fiber the first
 * request started.
 */
const RpcRoute = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const services = yield* Effect.context<RpcSerialization.RpcSerialization | Layer.Success<typeof AppHandlers>>()
    const serve = Effect.scoped(Effect.flatten(RpcServer.toHttpEffect(AppRpcs))).pipe(Effect.provide(services))
    yield* router.add("POST", "/rpc", (request) => {
      if (!isSameOrigin(request)) return Effect.succeed(forbidden)
      return signedIn(request).pipe(
        Effect.flatMap((authed) => (authed ? serve : Effect.succeed(HttpServerResponse.text("Unauthorized", { status: 401 })))),
      )
    })
  }),
).pipe(Layer.provide([AppHandlers, RpcSerialization.layerJson]))

const LoginBody = Schema.Struct({ password: Schema.String.check(Schema.isMaxLength(256)) })

const login = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest
  if (!isSameOrigin(request)) return forbidden
  const { password } = yield* HttpServerRequest.schemaBodyJson(LoginBody)
  return yield* Effect.promise(async () => {
    const client = clientKey(request.headers["cf-connecting-ip"])
    const lockedUntil = await runApp(LoginGuard.use((g) => g.attempt(client, Date.now())))
    if (lockedUntil !== null) {
      const minutes = Math.max(1, Math.ceil((lockedUntil - Date.now()) / 60_000))
      return HttpServerResponse.jsonUnsafe({ ok: false, error: `Trop d'essais. Réessaie dans ${minutes} min.` })
    }
    if (!(await passwordMatches(password))) {
      // Slow down guessing without blocking the isolate.
      await new Promise((resolve) => setTimeout(resolve, 400))
      return HttpServerResponse.jsonUnsafe({ ok: false, error: "Mot de passe incorrect" })
    }
    await runApp(LoginGuard.use((g) => g.succeeded(client)))
    const session = await appSession(request.headers.cookie)
    await session.update({ authed: true, key: await passwordKey(), epoch: await currentEpoch({ fresh: true }) })
    return withCookies(HttpServerResponse.jsonUnsafe({ ok: true }), session.writes)
  })
}).pipe(Effect.catchTag("SchemaError", () => Effect.succeed(HttpServerResponse.text("Bad Request", { status: 400 }))))

const logout = (everywhere: boolean) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest
    if (!isSameOrigin(request)) return forbidden
    return yield* Effect.promise(async () => {
      const session = await appSession(request.headers.cookie)
      if (everywhere) {
        if (!(await isAuthed(session.data))) return HttpServerResponse.text("Unauthorized", { status: 401 })
        await revokeAllSessions()
      }
      await session.clear()
      return withCookies(HttpServerResponse.jsonUnsafe({ ok: true }), session.writes)
    })
  })

const AuthRoutes = HttpRouter.addAll([
  HttpRouter.route("POST", "/auth/login", login),
  HttpRouter.route("POST", "/auth/logout", logout(false)),
  HttpRouter.route("POST", "/auth/logout-everywhere", logout(true)),
])

export const ApiRoutes = Layer.mergeAll(RpcRoute, AuthRoutes, securityHeaders)

/**
 * The browser's HTTP client, for the queries a page runs while it renders on the server: their
 * RPCs are served in the same isolate, with no network hop. The page was only rendered after
 * its session was checked, so the RPC endpoint's guard is skipped.
 *
 * Built on `makeWith` rather than `make`: `make` rejects the relative `/rpc` URL the RPC clients
 * share with the browser before any request mapping could make it absolute.
 */
export const InProcessHttpClient = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const services = yield* Effect.context<RpcSerialization.RpcSerialization | Layer.Success<typeof AppHandlers>>()
    const serve = Effect.scoped(Effect.flatten(RpcServer.toHttpEffect(AppRpcs))).pipe(Effect.provide(services))
    return HttpClient.makeWith<never, never, HttpClientError.HttpClientError, never>(
      Effect.flatMap((request: HttpClientRequest.HttpClientRequest) => {
        const body = request.body._tag === "Uint8Array" || request.body._tag === "Raw" ? (request.body.body as BodyInit) : null
        const web = new Request(new URL(request.url, "http://runway.internal"), {
          method: request.method,
          headers: request.headers as Record<string, string>,
          body,
        })
        return serve.pipe(
          Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(web)),
          Effect.map((response) => HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(response))),
        )
      }),
      Effect.succeed,
    )
  }),
).pipe(Layer.provide([AppHandlers, RpcSerialization.layerJson]))
