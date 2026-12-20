// Model: one client "a" guessing the password, and a client "b" who knows it, against LoginGuard.
// The SQL is transcribed in login-guard-sql.ts. Time is in ticks; several requests may share a tick.
// Real limits: 10 per client, 100 global, window = lock = 15 min. Scaled with the same ratios:
// 2 per client, 20 global (1:10), window = lock = 2 ticks (1:1).
import { attemptBatch, type Row } from "./login-guard-sql.ts"

const LIMITS = { max: 2, globalMax: 20, window: 2, lock: 2 }
const HORIZON = 5

let now = 0
let global: Row | null = null
let rows: { a: Row | null; b: Row | null } = { a: null, b: null }
// Ghosts.
let checks: number[] = [0, 0, 0, 0, 0, 0] // password checks "a" was let through, per tick
let lockedClientCounted = false
let bAttempts = 0 // two logins are enough to go through LoginGuard.succeeded
let bLetThrough = false

/** A wrong guess from "a". */
export const guess = () => {
  const r = attemptBatch(global, rows.a, now, LIMITS)
  if (r.clientLocked && r.global !== global) lockedClientCounted = true
  global = r.global
  rows = { ...rows, a: r.row }
  if (!r.blocked) checks = checks.map((n, i) => (i === now ? n + 1 : n))
}

/** A login attempt from "b"; if it is let through, the password matches. */
export const login = () => {
  if (bAttempts >= 2) return
  bAttempts++
  const r = attemptBatch(global, rows.b, now, LIMITS)
  global = r.global
  rows = { ...rows, b: r.row }
  bLetThrough = !r.blocked
}

/** LoginGuard.succeeded after b's password matched: deletes b's row. */
export const loginSucceeds = () => {
  if (!bLetThrough) return
  bLetThrough = false
  rows = { ...rows, b: null }
}

export const tick = () => {
  if (now >= HORIZON) return
  now += 1
}

/** At most `max` password checks for a client in any window. */
export const atMostMaxChecksPerWindow = () => {
  for (let t = 0; t + LIMITS.window - 1 <= HORIZON; t++) {
    let sum = 0
    for (let i = t; i < t + LIMITS.window; i++) sum += checks[i]!
    if (sum > LIMITS.max) return false
  }
  return true
}

/** "one client hammering the form only locks itself out": the global lock never holds. */
export const oneClientOnlyLocksItself = () => !(global !== null && global.lockedUntil > now)

/** "Attempts from a locked client are not counted globally." */
export const lockedClientNotCounted = () => !lockedClientCounted
