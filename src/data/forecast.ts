import { monthOf } from "#domain/dates"
import { AppRoute } from "#routes"
import type { AccountItem, Forecast } from "./types.ts"

/** The account the forecast opens on: the first open budget account, or all of them. */
export const defaultForecastAccount = (accounts: ReadonlyArray<AccountItem>) => accounts.find((a) => !a.closed && !a.offBudget)?.id ?? "all"

/** `month` is left out for the current month, so every screen showing it shares one cached forecast. */
export const forecastScope = (account: string, month?: string) => ({
  ...(account === "all" ? {} : { accountId: account }),
  ...(month ? { month } : {}),
})

/** The account's forecast, on the month of its coming overdraft if it has one: that is where its cause is listed. */
export const forecastHref = (account: string, f: Forecast) => {
  const month = f.overdraft ? monthOf(f.overdraft) : f.month
  return AppRoute.Forecast.href({ search: { account, ...(month === f.month ? {} : { month }) } })
}
