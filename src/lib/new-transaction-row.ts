import type { TxFilter, TxPage, TxRow } from "#server/services/transactions"

/**
 * The first page of a register with `row` added where the server will list it: above the operations of its day, with the
 * running balances that follow. The page is returned as it was when only the server can tell whether or
 * where the row shows: a filtered register, or a date older than the operations loaded.
 */
export const withNewRow = (page: TxPage, filter: TxFilter, row: TxRow): TxPage => {
  const { accountId, ...filters } = filter
  if (Object.values(filters).some((value) => value !== undefined)) return page
  if (accountId !== undefined && accountId !== row.accountId) return page
  const below = page.rows.findIndex((r) => r.date <= row.date)
  if (below === -1 && page.next !== null) return page
  const at = below === -1 ? page.rows.length : below
  // Only the register of one account has running balances.
  const previous = below === -1 ? 0 : (page.rows[below]?.balance ?? null)
  const balance = accountId === undefined || previous === null ? null : previous + row.amount
  return {
    ...page,
    total: page.total === null ? null : page.total + 1,
    rows: [
      ...page.rows.slice(0, at).map((r) => (r.balance === null ? r : { ...r, balance: r.balance + row.amount })),
      { ...row, balance },
      ...page.rows.slice(at),
    ],
  }
}
