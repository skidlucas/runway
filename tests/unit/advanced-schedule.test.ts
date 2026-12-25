import { describe, expect, it } from "vitest"
import { withAdvancedSchedule } from "#lib/advanced-schedule"
import type { ScheduleDto } from "#server/services/schedules"

const TODAY = "2026-10-20"

const schedule = (id: string, nextDate: string, extra: Partial<ScheduleDto> = {}): ScheduleDto => ({
  id,
  name: id,
  payeeId: null,
  payeeName: null,
  accountId: "checking",
  accountName: "Courant",
  categoryId: null,
  categoryName: null,
  amount: -1000,
  notes: null,
  recurrence: { unit: "month", interval: 1 },
  recurrenceLabel: "Tous les mois",
  startDate: nextDate,
  endDate: null,
  nextDate,
  autoPost: false,
  active: true,
  overdue: nextDate < TODAY,
  remaining: null,
  lastBooked: null,
  readable: true,
  ...extra,
})

const advanced = (s: ScheduleDto) => withAdvancedSchedule([s], s.id, TODAY)[0]!

describe("a schedule whose next occurrence is booked or skipped", () => {
  it("moves on to its next date and to its place in the list", () => {
    const list = [schedule("rent", "2026-10-05"), schedule("phone", "2026-10-25"), schedule("old", "2026-01-01", { active: false, overdue: false })]
    const result = withAdvancedSchedule(list, "rent", TODAY)
    expect(result.map((s) => [s.id, s.nextDate, s.overdue])).toEqual([
      ["phone", "2026-10-25", false],
      ["rent", "2026-11-05", false],
      ["old", "2026-01-01", false],
    ])
  })

  it("stays late when several occurrences are", () => {
    expect(advanced(schedule("rent", "2026-08-05"))).toMatchObject({ nextDate: "2026-09-05", overdue: true, active: true })
  })

  it("counts down to its end date, then ends", () => {
    const loan = advanced(schedule("loan", "2026-10-05", { endDate: "2026-11-30" }))
    expect(loan).toMatchObject({ nextDate: "2026-11-05", active: true, remaining: { count: 1, total: 1000, until: "2026-11-05" } })
    expect(advanced(loan)).toMatchObject({ active: false, overdue: false, remaining: null })
  })

  it("ends a one-off", () => {
    expect(advanced(schedule("dentist", "2026-10-05", { recurrence: { unit: "once", interval: 1 } }))).toMatchObject({ active: false, overdue: false })
  })

  it("moves an occurrence of a weekend to the Monday after", () => {
    // 2026-11-01 is a Sunday.
    const rent = schedule("rent", "2026-10-01", { recurrence: { unit: "month", interval: 1, skipWeekend: true } })
    expect(advanced(rent).nextDate).toBe("2026-11-02")
  })

  it("leaves an ended or unreadable schedule as it is", () => {
    const ended = schedule("old", "2026-01-01", { active: false, overdue: false })
    expect(advanced(ended)).toEqual(ended)
  })
})
