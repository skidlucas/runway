import { Context, Effect, Layer } from "effect"
import { ageOfMoney, type MoneyDay, type Outflow } from "#domain/age-of-money"
import { type BudgetCell, type BudgetInputs, type BudgetMonth, computeBudget } from "#domain/budget-engine"
import { addMonths, type Day, firstDay, isMonth, lastDay, type Month } from "#domain/dates"
import { type PlannedCategory, plannedByCategory } from "#domain/planned"
import { Db, type DbError } from "../db/client"
import { BUDGET_LINE_ALONE, UNCATEGORIZED } from "../db/predicates"
import { Invalid } from "../errors"
import { Categories, type CategoryGroupDto } from "./categories"
import { type ScheduleDto, Schedules } from "./schedules"
import { Settings } from "./settings"

export type BudgetCategoryRow = {
  id: string
  name: string
  hidden: boolean
  isIncome: boolean
  budgeted: number
  /** Positive amount spent this month (income categories: amount received). */
  spent: number
  available: number
  carryIn: number
  carryover: boolean
  /** Average monthly spending over the 3 previous months, positive. */
  average3: number
  lastMonthBudgeted: number
  /** What the category's expense schedules need this month; null without any. */
  planned: PlannedCategory | null
}

export type BudgetGroupRow = {
  id: string
  name: string
  isIncome: boolean
  hidden: boolean
  budgeted: number
  spent: number
  available: number
  /** Sum of the categories' `planned.amount`. */
  plannedTotal: number
  categories: BudgetCategoryRow[]
}

export type BudgetMonthDto = {
  month: Month
  toBudget: number
  income: number
  budgeted: number
  spent: number
  available: number
  fromLastMonth: number
  lastMonthOverspent: number
  /** Income held for next month: taken out of this month's `toBudget`, added to next month's. */
  buffered: number
  overspentCount: number
  uncategorized: { count: number; amount: number }
  groups: BudgetGroupRow[]
}

export type MoveTarget = { kind: "category"; id: string } | { kind: "toBudget" }

export type FillMode =
  | { kind: "copyLastMonth" }
  | { kind: "average"; months: number }
  | { kind: "zero" }
  | { kind: "spent" }
  | { kind: "planned" }

export class Budget extends Context.Service<
  Budget,
  {
    /** Raw engine output for months up to `until` (shared with forecast and insights). */
    compute(until: Month): Effect.Effect<{ months: Map<Month, BudgetMonth>; tree: CategoryGroupDto[] }, DbError>
    month(month: Month): Effect.Effect<BudgetMonthDto, DbError | Invalid>
    /** Days, at the end of the month or today if sooner; null without enough history. */
    ageOfMoney(month: Month): Effect.Effect<number | null, DbError | Invalid>
    setAmount(month: Month, categoryId: string, amount: number): Effect.Effect<void, DbError | Invalid>
    setCarryover(month: Month, categoryId: string, carryover: boolean): Effect.Effect<void, DbError | Invalid>
    /**
     * Bulk fill: copy last month, average of the last N months, what was spent, zero everything,
     * or what the schedules still need ("planned" only raises budgets, and leaves the categories
     * without schedules untouched).
     */
    fill(month: Month, mode: FillMode, categoryIds?: ReadonlyArray<string>): Effect.Effect<number, DbError | Invalid>
    move(month: Month, from: MoveTarget, to: MoveTarget, amount: number): Effect.Effect<void, DbError | Invalid>
  }
>()("runway/server/services/Budget") {
  static readonly layer = Layer.effect(
    Budget,
    Effect.gen(function* () {
      const db = yield* Db
      const categoriesService = yield* Categories
      const settings = yield* Settings
      const schedulesService = yield* Schedules

      const loadInputs = (until: Month) =>
        Effect.all([
          categoriesService.tree,
          db.use(async (_, d1) => {
            const [activity, cells, buffers] = await d1.batch([
              d1
                .prepare(
                  // Totals per day first, walking the (date, category) index in order: grouping the
                  // lines by month directly sorts them in a temporary table, which D1 counts as
                  // reading every line a second time.
                  `SELECT substr(date, 1, 7) AS month, categoryId, SUM(total) AS total FROM (
                     SELECT t.date, t.category_id AS categoryId, SUM(t.amount) AS total
                     FROM transactions t INDEXED BY tx_date_category_idx
                     WHERE ${BUDGET_LINE_ALONE} AND t.category_id IS NOT NULL AND t.date <= ?
                     GROUP BY t.date, t.category_id)
                   GROUP BY month, categoryId`,
                )
                .bind(lastDay(until)),
              d1
                .prepare("SELECT month, category_id AS categoryId, amount, carryover FROM budgets WHERE month <= ?")
                .bind(until),
              d1.prepare("SELECT month, buffered FROM budget_months WHERE month <= ?").bind(until),
            ])
            return {
              activity: (activity?.results ?? []) as Array<{ month: string; categoryId: string; total: number }>,
              cells: (cells?.results ?? []) as Array<{ month: string; categoryId: string; amount: number; carryover: number }>,
              buffers: (buffers?.results ?? []) as Array<{ month: string; buffered: number }>,
            }
          }),
        ], { concurrency: "unbounded" }).pipe(
          Effect.map(([tree, raw]) => {
            const activity = new Map<Month, Map<string, number>>()
            for (const r of raw.activity) {
              const m = activity.get(r.month) ?? new Map<string, number>()
              m.set(r.categoryId, r.total)
              activity.set(r.month, m)
            }
            const budgeted = new Map<Month, Map<string, BudgetCell>>()
            for (const r of raw.cells) {
              const m = budgeted.get(r.month) ?? new Map<string, BudgetCell>()
              m.set(r.categoryId, { amount: r.amount, carryover: r.carryover === 1 })
              budgeted.set(r.month, m)
            }
            const inputs: BudgetInputs = {
              categories: tree.flatMap((g) => g.categories.map((c) => ({ id: c.id, isIncome: c.isIncome }))),
              activity,
              budgeted,
              buffered: new Map(raw.buffers.map((b) => [b.month, b.buffered])),
            }
            return { tree, inputs }
          }),
        )

      const compute = (until: Month) =>
        loadInputs(until).pipe(
          Effect.map(({ tree, inputs }) => ({ tree, months: computeBudget(inputs, until) })),
          Effect.withSpan("Budget.compute"),
        )

      // Money entering or leaving the budget: transfers between budget accounts move nothing. The
      // accounts and payees are looked up once in subqueries rather than joined to every line (the
      // payee of a line always exists: payee_id is a foreign key).
      const BUDGET_FLOWS = `t.account_id IN (SELECT id FROM accounts WHERE off_budget = 0)
         AND t.parent_id IS NULL AND t.date <= ?
         AND (t.payee_id IS NULL OR t.payee_id IN (
           SELECT p.id FROM payees p LEFT JOIN accounts o ON o.id = p.transfer_account_id
           WHERE p.transfer_account_id IS NULL OR o.off_budget = 1))`
      // YNAB averages the age over the last 10 outflows.
      const AGE_SAMPLE = 10

      const ageAt = (until: Day) =>
        db
          .use((_, d1) =>
            d1.batch([
            d1
              // In date order through the index, so grouping by day needs no temporary sort.
              .prepare(
                `SELECT t.date AS date,
                   SUM(CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END) AS inflow,
                   SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END) AS outflow
                 FROM transactions t INDEXED BY tx_date_category_idx WHERE ${BUDGET_FLOWS} GROUP BY t.date`,
              )
              .bind(until),
            d1
              .prepare(
                `SELECT t.date AS date, -t.amount AS amount FROM transactions t WHERE ${BUDGET_FLOWS} AND t.amount < 0
                 ORDER BY t.date DESC, t.created_at DESC, t.id DESC LIMIT ${AGE_SAMPLE}`,
              )
              .bind(until),
            ]),
          )
          .pipe(
            Effect.map(([days, last]) => {
              const sample = ((last?.results ?? []) as Outflow[]).toReversed()
              const sampled = new Map<Day, number>()
              for (const o of sample) sampled.set(o.date, (sampled.get(o.date) ?? 0) + o.amount)
              const rest = ((days?.results ?? []) as MoneyDay[]).map((d) => ({ ...d, outflow: d.outflow - (sampled.get(d.date) ?? 0) }))
              return ageOfMoney(rest, sample)
            }),
          )

      const plannedFactsIn = (m: Month) =>
        db.use(async (_, d1) => {
          const [inflows, booked] = await d1.batch([
            d1
              // Money coming into a category (a refund, a loan) funds its schedules like money budgeted there.
              .prepare(
                `SELECT t.category_id AS id, SUM(t.amount) AS total
                 FROM transactions t INDEXED BY tx_date_category_idx
                 WHERE ${BUDGET_LINE_ALONE} AND t.category_id IS NOT NULL AND t.amount > 0 AND t.date BETWEEN ? AND ?
                 GROUP BY t.category_id`,
              )
              .bind(firstDay(m), lastDay(m)),
            d1
              // Split lines carry the schedule of their parent: only the parent counts as a booking.
              .prepare(
                `SELECT t.schedule_id AS id, COUNT(*) AS total
                 FROM transactions t INDEXED BY tx_date_category_idx
                 WHERE t.schedule_id IS NOT NULL AND t.parent_id IS NULL AND t.date BETWEEN ? AND ?
                 GROUP BY t.schedule_id`,
              )
              .bind(firstDay(m), lastDay(m)),
          ])
          const toMap = (r: typeof inflows) => new Map(((r?.results ?? []) as Array<{ id: string; total: number }>).map((x) => [x.id, x.total]))
          return { inflows: toMap(inflows), booked: toMap(booked) }
        })

      const NO_FACTS = { inflows: new Map<string, number>(), booked: new Map<string, number>() }

      const plannedIn = (
        m: Month,
        current: BudgetMonth | undefined,
        schedules: ReadonlyArray<ScheduleDto>,
        { inflows, booked }: { inflows: ReadonlyMap<string, number>; booked: ReadonlyMap<string, number> },
      ) =>
        plannedByCategory(
          schedules.filter((s) => s.readable).map((s) => ({
            id: s.id,
            name: s.name ?? s.payeeName ?? "Échéance",
            categoryId: s.categoryId,
            amount: s.amount,
            timing: { startDate: s.startDate, endDate: s.endDate, recurrence: s.recurrence },
            nextDate: s.nextDate,
            active: s.active,
            lastBooked: s.lastBooked,
            bookedInMonth: booked.get(s.id) ?? 0,
          })),
          m,
          new Map([...(current?.categories ?? [])].map(([id, cell]) => [id, cell.carryIn + (inflows.get(id) ?? 0)])),
        )

      const checkMonth = (month: Month) =>
        isMonth(month) ? Effect.void : Effect.fail(new Invalid({ message: `Mois invalide : ${month}` }))

      const uncategorizedIn = (m: Month) =>
        db.use((_, d1) =>
          d1
            .prepare(
              `SELECT COUNT(*) AS count, COALESCE(SUM(t.amount), 0) AS amount
               FROM transactions t JOIN accounts a ON a.id = t.account_id
               LEFT JOIN payees p ON p.id = t.payee_id
               WHERE ${UNCATEGORIZED} AND t.date BETWEEN ? AND ?`,
            )
            .bind(firstDay(m), lastDay(m))
            .first<{ count: number; amount: number }>(),
        )

      const ageOfMoneyIn = Effect.fn("Budget.ageOfMoney")(function* (m: Month) {
        yield* checkMonth(m)
        const today = yield* settings.today
        return yield* ageAt(lastDay(m) < today ? lastDay(m) : today)
      })

      const month = Effect.fn("Budget.month")(function* (m: Month) {
        yield* checkMonth(m)
        const [{ tree, months }, uncategorized, schedules, facts] = yield* Effect.all(
          [compute(m), uncategorizedIn(m), schedulesService.list, plannedFactsIn(m)],
          { concurrency: "unbounded" },
        )
        const current = months.get(m)!
        const planned = plannedIn(m, current, schedules, facts)
        const previous = [1, 2, 3].map((d) => months.get(addMonths(m, -d)))

        let overspentCount = 0
        const groups: BudgetGroupRow[] = tree.map((g) => {
          const categories = g.categories.map((c): BudgetCategoryRow => {
            const cell = current.categories.get(c.id)
            // Activity is signed like the account (spending is negative); rows show it as a positive
            // amount spent, or received for an income category.
            const toShown = c.isIncome ? 1 : -1
            const history = previous.map((p) => p?.categories.get(c.id)?.activity ?? 0)
            const row = {
              id: c.id,
              name: c.name,
              hidden: c.hidden,
              isIncome: c.isIncome,
              budgeted: cell?.budgeted ?? 0,
              spent: toShown * (cell?.activity ?? 0),
              available: cell?.available ?? 0,
              carryIn: cell?.carryIn ?? 0,
              carryover: cell?.carryover ?? false,
              average3: Math.round((toShown * history.reduce((a, b) => a + b, 0)) / 3),
              lastMonthBudgeted: previous[0]?.categories.get(c.id)?.budgeted ?? 0,
              planned: c.isIncome ? null : (planned.get(c.id) ?? null),
            }
            if (!c.isIncome && row.available < 0) overspentCount++
            return row
          })
          return {
            id: g.id,
            name: g.name,
            isIncome: g.isIncome,
            hidden: g.hidden,
            budgeted: categories.reduce((a, c) => a + c.budgeted, 0),
            spent: categories.reduce((a, c) => a + c.spent, 0),
            available: categories.reduce((a, c) => a + c.available, 0),
            plannedTotal: categories.reduce((a, c) => a + (c.planned?.amount ?? 0), 0),
            categories,
          }
        })

        return {
          month: m,
          toBudget: current.toBudget,
          income: current.income,
          budgeted: current.totalBudgeted,
          spent: -current.totalActivity,
          available: current.totalAvailable,
          fromLastMonth: current.fromLastMonth,
          lastMonthOverspent: current.lastMonthOverspent,
          buffered: current.buffered,
          overspentCount,
          uncategorized: { count: uncategorized?.count ?? 0, amount: uncategorized?.amount ?? 0 },
          groups,
        } satisfies BudgetMonthDto
      })

      // The engine ignores the budget of an income category, so a row written there changes nothing
      // shown, yet comes back to life if the category later moves to an expense group.
      const checkExpense = (categoryIds: ReadonlyArray<string>) =>
        db
          .use((_, d1) =>
            d1
              .prepare("SELECT 1 FROM categories WHERE is_income = 1 AND id IN (SELECT value FROM json_each(?)) LIMIT 1")
              .bind(JSON.stringify(categoryIds))
              .first(),
          )
          .pipe(
            Effect.flatMap((income) =>
              income ? Effect.fail(new Invalid({ message: "Une catégorie de revenus n'a pas de budget" })) : Effect.void,
            ),
          )

      const upsertAmounts = (m: Month, amounts: ReadonlyArray<readonly [string, number]>) =>
        db.batch(
          amounts.length === 0
            ? []
            : [
                db.d1
                  .prepare(
                    `INSERT INTO budgets (month, category_id, amount, carryover)
                     SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'),
                            COALESCE((SELECT b.carryover FROM budgets b
                                      WHERE b.category_id = json_extract(value, '$[0]') AND b.month < ?
                                      ORDER BY b.month DESC LIMIT 1), 0)
                     FROM json_each(?) WHERE true
                     ON CONFLICT(month, category_id) DO UPDATE SET amount = excluded.amount`,
                  )
                  .bind(m, m, JSON.stringify(amounts)),
              ],
        )

      const setAmount = Effect.fn("Budget.setAmount")(function* (m: Month, categoryId: string, amount: number) {
        yield* checkMonth(m)
        if (!Number.isInteger(amount)) return yield* new Invalid({ message: "Montant invalide" })
        yield* checkExpense([categoryId])
        yield* upsertAmounts(m, [[categoryId, amount]])
      })

      const setCarryover = Effect.fn("Budget.setCarryover")(function* (
        m: Month,
        categoryId: string,
        carryover: boolean,
      ) {
        yield* checkMonth(m)
        yield* checkExpense([categoryId])
        // Like Actual, the choice applies to this month and every later month already budgeted.
        yield* db.batch([
          db.d1
            .prepare(
              `INSERT INTO budgets (month, category_id, amount, carryover) VALUES (?, ?, 0, ?)
               ON CONFLICT(month, category_id) DO UPDATE SET carryover = excluded.carryover`,
            )
            .bind(m, categoryId, carryover ? 1 : 0),
          db.d1
            .prepare("UPDATE budgets SET carryover = ? WHERE category_id = ? AND month > ?")
            .bind(carryover ? 1 : 0, categoryId, m),
        ])
      })

      const fill = Effect.fn("Budget.fill")(function* (m: Month, mode: FillMode, categoryIds?: ReadonlyArray<string>) {
        yield* checkMonth(m)
        const [{ tree, months }, schedules, facts] = yield* Effect.all(
          [
            compute(m),
            mode.kind === "planned" ? schedulesService.list : Effect.succeed([]),
            mode.kind === "planned" ? plannedFactsIn(m) : Effect.succeed(NO_FACTS),
          ],
          { concurrency: "unbounded" },
        )
        const planned = plannedIn(m, months.get(m), schedules, facts)
        const wanted = categoryIds ? new Set(categoryIds) : null
        const expense = tree
          .filter((g) => !g.isIncome)
          .flatMap((g) => g.categories)
          .filter((c) => !c.hidden && (!wanted || wanted.has(c.id)) && (mode.kind !== "planned" || planned.has(c.id)))
        const amounts = expense.map((c): readonly [string, number] => {
          switch (mode.kind) {
            case "planned":
              return [c.id, Math.max(months.get(m)?.categories.get(c.id)?.budgeted ?? 0, planned.get(c.id)?.target ?? 0)]
            case "zero":
              return [c.id, 0]
            case "copyLastMonth":
              return [c.id, months.get(addMonths(m, -1))?.categories.get(c.id)?.budgeted ?? 0]
            case "spent":
              return [c.id, Math.max(0, -(months.get(m)?.categories.get(c.id)?.activity ?? 0))]
            case "average": {
              // The budget page offers 3, 6 and 12 months; the API accepts more but averages two years at most.
              const n = Math.min(Math.max(mode.months, 1), 24)
              let total = 0
              for (let i = 1; i <= n; i++) total += months.get(addMonths(m, -i))?.categories.get(c.id)?.activity ?? 0
              // Round to the euro: averages to the cent look like noise in a budget.
              return [c.id, Math.max(0, Math.round(-total / n / 100) * 100)]
            }
          }
        })
        yield* upsertAmounts(m, amounts)
        return amounts.length
      })

      const move = Effect.fn("Budget.move")(function* (m: Month, from: MoveTarget, to: MoveTarget, amount: number) {
        yield* checkMonth(m)
        if (!Number.isInteger(amount) || amount <= 0) return yield* new Invalid({ message: "Montant invalide" })
        if (from.kind === "toBudget" && to.kind === "toBudget") return
        if (from.kind === "category" && to.kind === "category" && from.id === to.id) return
        // Deltas applied by SQLite rather than amounts read then written: two moves at the same
        // time both count.
        const deltas: Array<readonly [string, number]> = []
        if (from.kind === "category") deltas.push([from.id, -amount])
        if (to.kind === "category") deltas.push([to.id, amount])
        yield* checkExpense(deltas.map(([id]) => id))
        yield* db.batch(
          deltas.map(([categoryId, delta]) =>
            db.d1
              .prepare(
                `INSERT INTO budgets (month, category_id, amount, carryover)
                 VALUES (?1, ?2, ?3, COALESCE((SELECT b.carryover FROM budgets b
                                               WHERE b.category_id = ?2 AND b.month < ?1
                                               ORDER BY b.month DESC LIMIT 1), 0))
                 ON CONFLICT(month, category_id) DO UPDATE SET amount = budgets.amount + excluded.amount`,
              )
              .bind(m, categoryId, delta),
          ),
        )
      })

      return Budget.of({ compute, month, ageOfMoney: ageOfMoneyIn, setAmount, setCarryover, fill, move })
    }),
  )
}
