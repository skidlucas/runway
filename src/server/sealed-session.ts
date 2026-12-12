import { defaults, seal, unseal } from "iron-webcrypto"

export type CookieOptions = {
  readonly path?: string
  readonly secure?: boolean
  readonly httpOnly?: boolean
  readonly sameSite?: "lax" | "strict" | "none"
  readonly expires?: Date
}

/** A cookie the response has to set; an empty value with an expiry in the past deletes it. */
export type CookieWrite = { readonly name: string; readonly value: string; readonly options: CookieOptions }

export type SealedSessionConfig = {
  name: string
  /** At least 32 characters. */
  password: string
  /** Lifetime in seconds, counted from when the session was created. */
  maxAge: number
  cookie?: CookieOptions
}

type StoredSession<T> = { id: string; createdAt: number; data: T }

export const readCookie = (header: string | undefined, name: string): string | undefined => {
  for (const part of header?.split(";") ?? []) {
    const index = part.indexOf("=")
    if (index !== -1 && part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim())
  }
  return undefined
}

/**
 * Encrypted + signed session in an httpOnly cookie, in the iron format of the h3 session
 * TanStack Start used: cookies issued before the move to effect/ui stay valid. Writes are
 * collected in `writes`, for the response to set.
 */
export const openSealedSession = async <T extends object>(config: SealedSessionConfig, cookieHeader: string | undefined) => {
  const sealOptions = { ...defaults, ttl: config.maxAge * 1000 }
  const cookieOptions: CookieOptions = { path: "/", secure: true, httpOnly: true, ...config.cookie }

  let stored: StoredSession<Partial<T>> | undefined
  const sealed = readCookie(cookieHeader, config.name)
  if (sealed) {
    try {
      const unsealed = (await unseal(sealed, config.password, sealOptions)) as StoredSession<Partial<T>>
      if (Date.now() - unsealed.createdAt <= config.maxAge * 1000) stored = unsealed
    } catch {
      // Tampered, expired or sealed with another secret: start from an empty session.
    }
  }

  const writes: CookieWrite[] = []
  const session = {
    data: stored?.data ?? ({} as Partial<T>),
    writes,
    update: async (update: Partial<T>) => {
      stored ??= { id: crypto.randomUUID(), createdAt: Date.now(), data: {} }
      Object.assign(stored.data, update)
      session.data = stored.data
      writes.push({
        name: config.name,
        value: await seal(stored, config.password, sealOptions),
        options: { ...cookieOptions, expires: new Date(stored.createdAt + config.maxAge * 1000) },
      })
    },
    clear: async () => {
      stored = undefined
      session.data = {}
      writes.push({ name: config.name, value: "", options: { ...cookieOptions, expires: new Date(0) } })
    },
  }
  return session
}
