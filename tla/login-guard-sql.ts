// LoginGuard.attempt's D1 batch (src/server/services/login-guard.ts), transcribed by hand for the
// login-guard models: edit it when the SQL changes. The batch runs as one transaction.

export type Row = { attempts: number; windowStart: number; lockedUntil: number }

export type Limits = { max: number; globalMax: number; window: number; lock: number }

// The upsert shared by both counters (every CASE reads the old row). A client's window restarts only after
// a full window without any attempt (window_start holds its last counted attempt); the global one is fixed.
const upsert = (row: Row | null, now: number, ceiling: number, slides: boolean, l: Limits): Row => {
  if (row === null) return { attempts: 1, windowStart: now, lockedUntil: 0 }
  if (row.lockedUntil > now) return row
  if (row.windowStart <= now - l.window || row.lockedUntil > 0) return { attempts: 1, windowStart: now, lockedUntil: 0 }
  return {
    attempts: row.attempts + 1,
    windowStart: slides ? now : row.windowStart,
    lockedUntil: row.attempts + 1 > ceiling ? now + l.lock : 0,
  }
}

/** One attempt from a client whose row is `row` (null: none, or a new address). */
export const attemptBatch = (global: Row | null, row: Row | null, now: number, l: Limits) => {
  // COUNT_GLOBAL: only for a client that is not locked.
  const clientLocked = row !== null && row.lockedUntil > now
  const nextGlobal = clientLocked ? global : upsert(global, now, l.globalMax, false, l)
  // COUNT_CLIENT: only while the global lock does not hold (it reads the global row just written).
  const globalLocked = nextGlobal !== null && nextGlobal.lockedUntil > now
  let nextRow = globalLocked ? row : upsert(row, now, l.max, true, l)
  // DELETE expired client rows.
  if (nextRow !== null && nextRow.lockedUntil <= now && nextRow.windowStart <= now - l.window) nextRow = null
  // SELECT max(locked_until).
  const blocked = Math.max(nextGlobal?.lockedUntil ?? 0, nextRow?.lockedUntil ?? 0) > now
  return { global: nextGlobal, row: nextRow, blocked, clientLocked, globalLocked }
}
