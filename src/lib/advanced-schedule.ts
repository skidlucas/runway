import type { Day } from "#domain/dates"
import { remainingOccurrences } from "#domain/planned"
import { advance } from "#domain/recurrence"
import type { ScheduleDto } from "#server/services/schedules"

/** The schedules, in the server's order, once the next occurrence of `id` is booked or skipped. */
export const withAdvancedSchedule = (schedules: ReadonlyArray<ScheduleDto>, id: string, today: Day): ScheduleDto[] =>
  schedules
    .map((s) => {
      if (s.id !== id || !s.active) return s
      const { nextDate, active } = advance(s, s.nextDate)
      return { ...s, nextDate, active, overdue: active && nextDate < today, remaining: active ? remainingOccurrences(s, nextDate, s.amount) : null }
    })
    .toSorted((a, b) => Number(b.active) - Number(a.active) || (a.nextDate < b.nextDate ? -1 : a.nextDate > b.nextDate ? 1 : 0))
