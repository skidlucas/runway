import type { AccountItem } from "./types.ts"

/** The account the forecast opens on: the first open budget account, or all of them. */
export const defaultForecastAccount = (accounts: ReadonlyArray<AccountItem>) => accounts.find((a) => !a.closed && !a.offBudget)?.id ?? "all"

/** `month` is left out for the current month, so every screen showing it shares one cached forecast. */
export const forecastScope = (account: string, month?: string) => ({
  ...(account === "all" ? {} : { accountId: account }),
  ...(month ? { month } : {}),
})
