import { Effect } from "effect"
import { addDays } from "#domain/dates"
import { PlanningRpcs } from "#domain/rpcs/PlanningRpcs"
import { Invalid } from "../errors.ts"
import { runRpc } from "../runtime.ts"
import { ForecastService } from "../services/forecast.ts"
import { registerRows, Schedules } from "../services/schedules.ts"
import { Settings } from "../services/settings.ts"

const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("fr-FR", { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export const PlanningHandlers = PlanningRpcs.toLayer({
  GetForecast: (scope) => runRpc(ForecastService.use((s) => s.month(scope))),
  GetUpcoming: (horizon) => runRpc(ForecastService.use((s) => s.upcoming(horizon))),
  // Schedule occurrences shown as forecast lines at the top of a register.
  GetScheduledRows: ({ accountId, days }) =>
    runRpc(
      Effect.gen(function* () {
        if (days < 0 || days > 366) return yield* new Invalid({ message: "Période invalide" })
        const today = yield* (yield* Settings).today
        const occurrences = yield* Schedules.use((s) => s.occurrences(today, addDays(today, days)))
        return { today, rows: registerRows(occurrences, accountId ?? null) }
      }),
    ),
  GetSchedules: () => runRpc(Schedules.use((s) => s.list)),
  GetScheduleSuggestions: () => runRpc(Schedules.use((s) => s.suggestions)),
  CreateSchedule: (input) => runRpc(Schedules.use((s) => s.create(input))),
  UpdateSchedule: ({ id, input, active }) =>
    runRpc(Schedules.use((s) => s.update(id, { ...input, ...(active === undefined ? {} : { active }) }))),
  DeleteSchedule: ({ id }) => runRpc(Schedules.use((s) => s.remove(id))),
  SkipSchedule: ({ id }) => runRpc(Schedules.use((s) => s.skip(id))),
  PostSchedule: ({ id, date }) => runRpc(Schedules.use((s) => s.post(id, date))),
  // Books due schedules. The browser sends its time zone so the server's "today" follows the user.
  SyncSchedules: ({ timeZone }) =>
    runRpc(
      Effect.gen(function* () {
        const settings = yield* Settings
        if (timeZone && isTimeZone(timeZone) && timeZone !== (yield* settings.get("timeZone"))) {
          yield* settings.set("timeZone", timeZone)
        }
        return yield* Schedules.use((s) => s.sync)
      }),
    ),
})
