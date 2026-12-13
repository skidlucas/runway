let bindings: Cloudflare.Env | undefined

// `vite build` imports the server entry in Node, where "cloudflare:workers" doesn't exist: the
// module is loaded on the first request instead, and every access reads the bindings lazily.
export const loadEnv = async () => {
  bindings ??= (await import("cloudflare:workers")).env as Cloudflare.Env
}

export const env = new Proxy({} as Cloudflare.Env, {
  get: (_, key) => {
    if (bindings === undefined) throw new Error("The Worker bindings are read before the first request")
    return bindings[key as keyof Cloudflare.Env]
  },
})
