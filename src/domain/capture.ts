import { type Day, diffDays, isDay, parseDay } from "./dates"

// A capture of a bank app shows several operations at once. These functions turn what the AI read
// into rows, and tell which of them the budget already holds.

/** A line as the AI reads it. The date comes in parts: `year` is null when the screen does not show it. */
export type OperationReading = {
  readonly day: number | null
  readonly month: number | null
  readonly year: number | null
  readonly amount: number | null
  readonly currency: string
  readonly payee: string | null
  readonly label: string
  readonly pending: boolean
}

export type CapturedRow = {
  /** Null when unreadable, such as under a header cut off by the capture. */
  readonly date: Day | null
  /** Signed cents. */
  readonly amount: number
  /** Short name, such as "Carrefour". */
  readonly payee: string | null
  /** The bank's own text, which rules match and the operation keeps. */
  readonly label: string
  readonly pending: boolean
}

/** Rows one capture can hold: reading more would outlast the AI call. */
export const MAX_CAPTURED_ROWS = 60

/** Days between two dates of what is likely one operation: a bank often books a payment later than it was made. */
export const DUPLICATE_DAYS = 4

const MAX_LABEL = 200

const cleaned = (value: string | null) => value?.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL) ?? ""

/** Without a year on screen, the closest one to today: on December 30, "2 janv." is three days away. */
const dayOf = ({ day, month, year }: OperationReading, today: Day): Day | null => {
  if (day === null || month === null) return null
  const thisYear = parseDay(today).y
  const candidates = (year === null ? [thisYear - 1, thisYear, thisYear + 1] : [year < 100 ? 2000 + year : year]).flatMap((y) => {
    const date = `${String(y).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
    return isDay(date) ? [date] : []
  })
  return candidates.toSorted((a, b) => Math.abs(diffDays(a, today)) - Math.abs(diffDays(b, today)))[0] ?? null
}

/** `unreadable` counts the lines left out: no amount, or not in euros. */
export const toCapturedRows = (readings: ReadonlyArray<OperationReading>, today: Day): { rows: CapturedRow[]; unreadable: number } => {
  const rows = readings.flatMap((reading): CapturedRow[] => {
    const amount = reading.amount === null || !Number.isFinite(reading.amount) ? 0 : Math.round(reading.amount * 100)
    if (amount === 0 || reading.currency.trim().toUpperCase() !== "EUR") return []
    const payee = cleaned(reading.payee)
    const label = cleaned(reading.label) || payee || "Opération"
    return [{ date: dayOf(reading, today), amount, payee: payee || null, label, pending: reading.pending }]
  })
  return { rows, unreadable: readings.length - rows.length }
}

// --- What the budget already holds ---------------------------------------------------

/** What is done of a row: decided from what it matches, or chosen by hand. */
export type RowChoice = "auto" | "add" | "skip" | { readonly clear: string }

export type RowToPair = {
  readonly id: string
  readonly date: Day | null
  /** Signed cents; null while the amount typed is not one. */
  readonly amount: number | null
  readonly pending: boolean
  /** The other account, once the row is a transfer. */
  readonly transferAccountId: string | null
  readonly choice: RowChoice
}

export type HeldTransaction = {
  readonly id: string
  readonly accountId: string
  readonly date: Day
  readonly amount: number
  readonly cleared: boolean
  readonly reconciled: boolean
  readonly transferAccountId: string | null
}

export type PlannedSchedule = {
  readonly id: string
  readonly accountId: string
  readonly payeeId: string | null
  readonly amount: number
  readonly nextDate: Day
  readonly autoPost: boolean
  readonly active: boolean
}

export type RowMatch<T, S> = {
  readonly transaction: T | null
  readonly schedule: S | null
  /** The operation of the other account that a transfer would create a second time. */
  readonly otherSide: T | null
}

export type RowAction =
  | { readonly kind: "add" }
  | { readonly kind: "clear"; readonly id: string }
  | { readonly kind: "skip"; readonly reason: "duplicate" | "scheduled" | "future" | "user" }
  | { readonly kind: "blocked"; readonly reason: "date" | "amount" | "otherSide" | "targetChanged" }

type PairContext<T, S> = {
  readonly accountId: string
  readonly today: Day
  readonly transactions: ReadonlyArray<T>
  readonly schedules: ReadonlyArray<S>
  readonly payees: ReadonlyArray<{ readonly id: string; readonly transferAccountId: string | null }>
}

type Edge = { readonly row: number; readonly target: number; readonly cost: number }

/**
 * Pairs each row with one target at most: as many pairs as possible, then the lowest total cost.
 * Each round adds one pair along the cheapest chain of changes (shortest augmenting path).
 */
const assign = (rows: number, targets: number, edges: ReadonlyArray<Edge>): ReadonlyArray<number | null> => {
  const targetOf = Array.from({ length: rows }, (): number | null => null)
  const rowOf = Array.from({ length: targets }, (): number | null => null)
  for (;;) {
    const rowCost = targetOf.map((target) => (target === null ? 0 : Number.POSITIVE_INFINITY))
    const targetCost = rowOf.map(() => Number.POSITIVE_INFINITY)
    const from = rowOf.map((): number | null => null)
    for (let changed = true; changed;) {
      changed = false
      for (const { row, target, cost } of edges) {
        const taken = targetOf[row] === target
        if (taken) {
          if (targetCost[target]! - cost < rowCost[row]!) {
            rowCost[row] = targetCost[target]! - cost
            changed = true
          }
        } else if (rowCost[row]! + cost < targetCost[target]!) {
          targetCost[target] = rowCost[row]! + cost
          from[target] = row
          changed = true
        }
      }
    }
    let end: number | null = null
    for (let t = 0; t < targets; t++) {
      if (rowOf[t] === null && Number.isFinite(targetCost[t]!) && (end === null || targetCost[t]! < targetCost[end]!)) end = t
    }
    if (end === null) return targetOf
    for (let target: number | null = end; target !== null;) {
      const row: number = from[target]!
      const previous: number | null = targetOf[row] ?? null
      targetOf[row] = target
      rowOf[target] = row
      target = previous
    }
  }
}

const near = (a: Day, b: Day) => Math.abs(diffDays(a, b)) <= DUPLICATE_DAYS

/** Dates first, then the operations still to clear. */
const distanceCost = (a: Day, b: Day, penalty = 0) => Math.abs(diffDays(a, b)) * 1000 + penalty

/** A schedule as the account sees it: a transfer planned from another account comes in with its sign flipped. */
export const scheduleSeenFrom = <S extends PlannedSchedule>(schedule: S, accountId: string, payees: PairContext<never, never>["payees"]) => {
  const other = payees.find((p) => p.id === schedule.payeeId)?.transferAccountId ?? null
  if (schedule.accountId === accountId) return { amount: schedule.amount, transferAccountId: other }
  return other === accountId ? { amount: -schedule.amount, transferAccountId: schedule.accountId } : null
}

/**
 * What the budget already holds of each row. A row that will not be recorded (future, undated,
 * skipped by hand) takes nothing, and neither does one added by hand: what it matched is left to the others.
 */
export const pairRows = <T extends HeldTransaction, S extends PlannedSchedule>(
  rows: ReadonlyArray<RowToPair>,
  { accountId, today, transactions, schedules, payees }: PairContext<T, S>,
): ReadonlyMap<string, RowMatch<T, S>> => {
  const matches = new Map<string, { transaction: T | null; schedule: S | null; otherSide: T | null }>(
    rows.map((row) => [row.id, { transaction: null, schedule: null, otherSide: null }]),
  )
  const recorded = rows.flatMap((row) =>
    row.date !== null && row.date <= today && row.amount !== null && row.choice !== "skip" ? [{ ...row, date: row.date, amount: row.amount }] : [],
  )
  const pair = <R extends (typeof recorded)[number], C>(among: ReadonlyArray<R>, targets: ReadonlyArray<C>, cost: (row: R, target: C) => number | null) => {
    const edges = among.flatMap((row, r) =>
      targets.flatMap((target, t): Edge[] => {
        const value = cost(row, target)
        return value === null ? [] : [{ row: r, target: t, cost: value }]
      }),
    )
    return assign(among.length, targets.length, edges).flatMap((t, r) => (t === null ? [] : [{ row: among[r]!, target: targets[t]! }]))
  }

  const own = transactions.filter((t) => t.accountId === accountId)
  const chosen = new Set<string>()
  for (const row of recorded) {
    if (typeof row.choice !== "object") continue
    const { clear } = row.choice
    const target = own.find((t) => t.id === clear)
    if (!target || chosen.has(clear) || target.amount !== row.amount || !near(target.date, row.date)) continue
    chosen.add(clear)
    matches.get(row.id)!.transaction = target
  }
  const automatic = recorded.filter((row) => row.choice === "auto")
  for (const { row, target } of pair(
    automatic,
    own.filter((t) => !chosen.has(t.id)),
    (r, t) => (t.amount === r.amount && near(t.date, r.date) ? distanceCost(t.date, r.date, t.cleared ? 1 : 0) : null),
  ))
    matches.get(row.id)!.transaction = target

  const adding = recorded.filter((row) => matches.get(row.id)!.transaction === null && typeof row.choice !== "object")
  const planned = schedules.flatMap((schedule) => {
    const seen = schedule.active ? scheduleSeenFrom(schedule, accountId, payees) : null
    return seen ? [{ schedule, amount: seen.amount }] : []
  })
  for (const { row, target } of pair(
    adding.filter((r) => r.choice === "auto"),
    planned,
    (r, s) => (s.amount === r.amount && near(s.schedule.nextDate, r.date) ? distanceCost(s.schedule.nextDate, r.date) : null),
  ))
    matches.get(row.id)!.schedule = target.schedule

  // One already recorded as a transfer has its own side here, which the row was paired with.
  const others = transactions.filter((t) => t.accountId !== accountId && t.transferAccountId === null)
  for (const { row, target } of pair(adding, others, (r, t) =>
    t.accountId === r.transferAccountId && t.amount === -r.amount && near(t.date, r.date) ? distanceCost(t.date, r.date) : null,
  ))
    matches.get(row.id)!.otherSide = target
  return matches
}

export const rowAction = (row: RowToPair, match: RowMatch<HeldTransaction, PlannedSchedule>, today: Day): RowAction => {
  if (row.choice === "skip") return { kind: "skip", reason: "user" }
  if (row.date === null) return { kind: "blocked", reason: "date" }
  if (row.date > today) return { kind: "skip", reason: "future" }
  if (row.amount === null || row.amount === 0) return { kind: "blocked", reason: "amount" }
  if (typeof row.choice === "object") return match.transaction ? { kind: "clear", id: match.transaction.id } : { kind: "blocked", reason: "targetChanged" }
  if (match.transaction && row.choice === "auto") {
    const { id, cleared, reconciled } = match.transaction
    return row.pending || cleared || reconciled ? { kind: "skip", reason: "duplicate" } : { kind: "clear", id }
  }
  if (match.schedule?.autoPost && row.choice === "auto") return { kind: "skip", reason: "scheduled" }
  if (match.otherSide) return { kind: "blocked", reason: "otherSide" }
  return { kind: "add" }
}
