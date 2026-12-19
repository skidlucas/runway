// Model: guesses spread over many addresses set off LoginGuard's global lock, while client "a" also guesses.
// The SQL is transcribed in login-guard-sql.ts. The global ceiling is small here (3) so the lock is reached;
// the claims checked do not depend on its ratio to the per-client ceiling (see login-guard.tla.ts for those).
import { attemptBatch, type Row } from "./login-guard-sql.ts"

const LIMITS = { max: 2, globalMax: 3, window: 2, lock: 2 }
const HORIZON = 4

let now = 0
let global: Row | null = null
let a: Row | null = null
// Ghosts.
let checks: number[] = [0, 0, 0, 0, 0] // password checks "a" was let through, per tick
let lockedClientCounted = false
let rowCreatedDuringGlobalLock = false

/** A wrong guess from "a". */
export const guess = () => {
  const r = attemptBatch(global, a, now, LIMITS)
  if (r.clientLocked && r.global !== global) lockedClientCounted = true
  if (r.globalLocked && a === null && r.row !== null) rowCreatedDuringGlobalLock = true
  global = r.global
  a = r.row
  if (!r.blocked) checks = checks.map((n, i) => (i === now ? n + 1 : n))
}

/** A wrong guess from an address never seen before; its own row is not followed. */
export const crowdGuess = () => {
  const r = attemptBatch(global, null, now, LIMITS)
  if (r.globalLocked && r.row !== null) rowCreatedDuringGlobalLock = true
  global = r.global
}

export const tick = () => {
  if (now >= HORIZON) return
  now += 1
}

/** At most `max` password checks for a client in any window, the global lock included. */
export const atMostMaxChecksPerWindow = () => {
  for (let t = 0; t + LIMITS.window - 1 <= HORIZON; t++) {
    let sum = 0
    for (let i = t; i < t + LIMITS.window; i++) sum += checks[i]!
    if (sum > LIMITS.max) return false
  }
  return true
}

/** "Attempts from a locked client are not counted globally." */
export const lockedClientNotCounted = () => !lockedClientCounted

/** "While the global lock holds no client row is created." */
export const noRowDuringGlobalLock = () => !rowCreatedDuringGlobalLock
