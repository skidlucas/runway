import type { AccountItem, Forecast } from "./types.ts"

/** The account the forecast opens on: the first open budget account, or all of them. */
export const defaultForecastAccount = (accounts: ReadonlyArray<AccountItem>) => accounts.find((a) => !a.closed && !a.offBudget)?.id ?? "all"

/** The first day to come whose balance is below zero, from an account that is not there yet. */
export const comingOverdraft = (forecast: Forecast) =>
  forecast.balanceToday < 0 ? undefined : forecast.days.find((day) => day.kind === "future" && day.balance < 0)?.date

/** `month` is left out for the current month, so every screen showing it shares one cached forecast. */
export const forecastScope = (account: string, month?: string) => ({
  ...(account === "all" ? {} : { accountId: account }),
  ...(month ? { month } : {}),
})
