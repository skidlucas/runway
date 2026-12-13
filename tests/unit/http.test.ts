import { Effect, Layer } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { afterAll, describe, expect, it, vi } from "vitest"

const { isAuthed } = vi.hoisted(() => ({ isAuthed: vi.fn(async () => false) }))
vi.mock("#server/session", async (original) => ({
  ...(await original<typeof import("#server/session")>()),
  appSession: async () => ({ data: {}, writes: [], update: async () => {}, clear: async () => {} }),
  isAuthed,
}))

const { ApiRoutes } = await import("#server/http")
const page = HttpRouter.add("GET", "/page", Effect.succeed(HttpServerResponse.text("<html>")))
const { handler, dispose } = HttpRouter.toWebHandler(Layer.mergeAll(ApiRoutes, page))
afterAll(() => dispose())

const rpc = (headers: Record<string, string>) =>
  handler(new Request("https://runway.example/rpc", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: "[]" }))

describe("the HTTP layer", () => {
  it("forbids framing and sniffing, and pins HTTPS only when served over HTTPS", async () => {
    const https = (await handler(new Request("https://runway.example/page"))).headers
    expect(https.get("X-Frame-Options")).toBe("DENY")
    expect(https.get("Content-Security-Policy")).toBe("frame-ancestors 'none'")
    expect(https.get("X-Content-Type-Options")).toBe("nosniff")
    expect(https.get("Referrer-Policy")).toBe("same-origin")
    expect(https.get("Strict-Transport-Security")).toBe("max-age=31536000")
    const http = (await handler(new Request("http://localhost:3000/page"))).headers
    expect(http.get("Strict-Transport-Security")).toBeNull()
    expect(http.get("X-Frame-Options")).toBe("DENY")
  })

  it("refuses server calls from another site, and from a signed-out browser", async () => {
    expect((await rpc({ "sec-fetch-site": "cross-site" })).status).toBe(403)
    expect((await rpc({ origin: "https://evil.example" })).status).toBe(403)
    expect((await rpc({})).status).toBe(403)
    expect((await rpc({ "sec-fetch-site": "same-origin" })).status).toBe(401)
    expect((await rpc({ origin: "https://runway.example" })).status).toBe(401)
  })

  it("refuses a login or a logout from another site", async () => {
    const post = (path: string) =>
      handler(new Request(`https://runway.example${path}`, { method: "POST", headers: { "sec-fetch-site": "cross-site" }, body: "{}" }))
    for (const path of ["/auth/login", "/auth/logout", "/auth/logout-everywhere"]) expect((await post(path)).status).toBe(403)
  })
})
