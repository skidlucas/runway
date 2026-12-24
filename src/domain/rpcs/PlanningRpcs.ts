import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import type { ForecastService } from "#server/services/forecast"
import type { Day as Today } from "#domain/dates"
import type { registerRows, Schedules } from "#server/services/schedules"
import { Cents, Day, Days, Id, Month, Name, Notes, PayeeInput, Recurrence } from "../inputs.ts"
import { AppFailure, OpaqueDefect, dto, returns } from "../rpc.ts"

export const ScheduleInput = Schema.Struct({
  name: Schema.optional(Schema.NullOr(Name)),
  payee: PayeeInput,
  accountId: Id,
  categoryId: Schema.NullOr(Id),
  amount: Cents,
  notes: Schema.optional(Schema.NullOr(Notes)),
  recurrence: Recurrence,
  startDate: Day,
  endDate: Schema.optional(Schema.NullOr(Day)),
  autoPost: Schema.Boolean,
})

const Horizon = { accountId: Schema.optional(Id), days: Days }

export const PlanningRpcs = RpcGroup.make(
  Rpc.make("GetForecast", {
    payload: { month: Schema.optional(Month), accountId: Schema.optional(Id) },
    success: returns<typeof ForecastService, "month">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("GetUpcoming", { payload: Horizon, success: returns<typeof ForecastService, "upcoming">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("GetScheduledRows", {
    payload: Horizon,
    success: dto<{ today: Today; rows: ReturnType<typeof registerRows> }>(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("GetSchedules", { payload: {}, success: returns<typeof Schedules, "list">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("GetScheduleSuggestions", { payload: {}, success: returns<typeof Schedules, "suggestions">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("CreateSchedule", { payload: ScheduleInput, success: returns<typeof Schedules, "create">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("UpdateSchedule", {
    payload: { id: Id, input: ScheduleInput, active: Schema.optional(Schema.Boolean) },
    success: returns<typeof Schedules, "update">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("DeleteSchedule", { payload: { id: Id }, success: returns<typeof Schedules, "remove">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("SkipSchedule", { payload: { id: Id }, success: returns<typeof Schedules, "skip">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("PostSchedule", {
    payload: { id: Id, date: Schema.optional(Day) },
    success: returns<typeof Schedules, "post">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("SyncSchedules", {
    payload: { timeZone: Schema.optional(Name) },
    success: returns<typeof Schedules, "sync">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
)
