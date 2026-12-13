import { Query } from "effect/ui"

/**
 * The queries that read each kind of data. A command declares what it writes, and its success
 * refreshes those queries only: the ones on screen are refetched, the others marked stale for
 * their next use. Leaving out a query that reads the data would show it stale.
 */
const READERS = {
  // Operations themselves (amount, date, account, payee, existence): balances, the budget, the
  // forecast, schedule history and every report.
  transactions: [
    "transactions",
    "accounts",
    "payees",
    "payeeNames",
    "budget",
    "ageOfMoney",
    "forecast",
    "upcoming",
    "scheduledRows",
    "schedules",
    "scheduleSuggestions",
    "ruleSuggestions",
    "insightView",
    "findings",
    "wealth",
    "accountsTotal",
    "cashFlow",
    "spendingComparison",
    "categorySpending",
  ],
  // Only the category of operations: no balance moves.
  transactionCategories: [
    "transactions",
    "payees",
    "payeeNames",
    "budget",
    "forecast",
    "upcoming",
    "ruleSuggestions",
    "scheduleSuggestions",
    "insightView",
    "findings",
    "cashFlow",
    "spendingComparison",
    "categorySpending",
  ],
  // Only the cleared flag of operations.
  cleared: ["transactions", "accounts"],
  // Account names, kinds, flags and order: shown or used to filter nearly everywhere.
  accounts: [
    "accounts",
    "transactions",
    "payees",
    "payeeNames",
    "budget",
    "ageOfMoney",
    "forecast",
    "upcoming",
    "scheduledRows",
    "schedules",
    "scheduleSuggestions",
    "insightView",
    "findings",
    "wealth",
    "accountsTotal",
    "cashFlow",
    "spendingComparison",
    "categorySpending",
  ],
  categories: [
    "categories",
    "budget",
    "transactions",
    "schedules",
    "scheduleSuggestions",
    "ruleSuggestions",
    "insightView",
    "findings",
    "cashFlow",
    "spendingComparison",
    "categorySpending",
  ],
  // Payee names, and which payee operations and schedules point at.
  payees: [
    "payees",
    "payeeNames",
    "transactions",
    "schedules",
    "scheduledRows",
    "upcoming",
    "forecast",
    "scheduleSuggestions",
    "ruleSuggestions",
    "insightView",
    "findings",
  ],
  budgets: ["budget", "insightView", "findings"],
  schedules: ["schedules", "scheduledRows", "upcoming", "forecast", "budget", "scheduleSuggestions", "findings"],
  rules: ["rules", "ruleSuggestions"],
  savedViews: ["savedViews"],
  dashboards: ["dashboards"],
  assets: ["wealth", "wealthAssets", "coinHistory"],
} as const

export type Written = keyof typeof READERS | "everything"
type Reader = (typeof READERS)[keyof typeof READERS][number]
export type QueryName = Reader | "categories" | "aiStatus" | "rules"

const tagOf = (written: keyof typeof READERS) => Query.Tag(`written/${written}`)
const kinds = Object.keys(READERS) as ReadonlyArray<keyof typeof READERS>

/** The tags to put on a query: one for each kind of data it reads. */
export const reads = (query: QueryName) => [
  ...kinds.filter((kind) => (READERS[kind] as ReadonlyArray<string>).includes(query)).map(tagOf),
  Query.Tag("written/everything"),
]

/** The tags a command's success invalidates, from the kinds of data it writes. */
export const writes = (...written: ReadonlyArray<Written>) =>
  written.flatMap((kind) => (kind === "everything" ? [...kinds.map(tagOf), Query.Tag("written/everything")] : [tagOf(kind)]))
