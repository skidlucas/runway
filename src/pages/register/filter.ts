import { forecastScope } from "#data/forecast"
import type { ScheduledRow, TxRow } from "#data/types"

export type RegisterSearch = {
  readonly categoryId?: string | undefined
  readonly month?: string | undefined
  readonly uncategorized?: boolean | undefined
  readonly q?: string | undefined
}

/** Schedules due within this many days show among the operations. */
export const DAYS_AHEAD = 5

export const isFiltered = (search: RegisterSearch) => Boolean(search.categoryId || search.month || search.uncategorized)

/** `accountId` is "all" for the register of every account. */
export const txFilterOf = (accountId: string, search: RegisterSearch) => {
  const text = search.q?.trim()
  return {
    ...forecastScope(accountId),
    ...(search.categoryId ? { categoryId: search.categoryId } : {}),
    ...(search.month ? { month: search.month } : {}),
    ...(search.uncategorized ? { uncategorized: true } : {}),
    ...(text ? { search: text } : {}),
  }
}

export const scheduledFilterOf = (accountId: string) => ({ ...forecastScope(accountId), days: DAYS_AHEAD })

/** Each schedule line goes above the operations of its day; both lists are newest first. */
export const interleave = <T>(
  rows: ReadonlyArray<TxRow>,
  scheduled: ReadonlyArray<ScheduledRow>,
  ofTx: (tx: TxRow) => ReadonlyArray<T>,
  ofScheduled: (row: ScheduledRow) => T,
): Array<T> => {
  const out: Array<T> = []
  let i = 0
  for (const tx of rows) {
    while (i < scheduled.length && scheduled[i]!.date >= tx.date) out.push(ofScheduled(scheduled[i++]!))
    out.push(...ofTx(tx))
  }
  while (i < scheduled.length) out.push(ofScheduled(scheduled[i++]!))
  return out
}

export const scheduledKey = (row: ScheduledRow) => `schedule:${row.scheduleId}:${row.dueDate}`
