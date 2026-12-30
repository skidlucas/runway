import { eq } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Result } from "effect"
import { type Day, isDay } from "#domain/dates"
import { orderStamps } from "#lib/import-bundle"
import { Db, type DbError } from "../db/client"
import { accounts, payees, transactions } from "../db/schema"
import { Invalid, NotFound } from "../errors"
import { Payees } from "./payees"
import { type ScheduleInput, Schedules } from "./schedules"
import { Settings } from "./settings"
import { type SplitInput, transactionInsertStatements, type TxInput, type TxPatch, type TxPayeeInput, Transactions } from "./transactions"

/** Where an entry ended up: a transaction when dated today or before, a one-off schedule after. */
export type Recorded = { kind: "transaction"; id: string } | { kind: "schedule"; id: string; date: Day }

/** An operation of a capture, as reviewed: its category is final, no rule runs on it. */
export type CaptureEntry = {
  readonly id: string
  readonly date: Day
  readonly amount: number
  readonly payee: TxPayeeInput
  readonly categoryId: string | null
  readonly cleared: boolean
  /** The bank's own text. */
  readonly importedPayee: string
  readonly splits?: ReadonlyArray<SplitInput> | undefined
}

/** An operation to clear, with what the review showed of it. */
export type CaptureClear = { readonly id: string; readonly date: Day; readonly amount: number }

// An operation changed since the review is left alone. The lines of a split follow their parent.
const CLEAR_SQL = `WITH picked AS MATERIALIZED (
    SELECT t.id FROM json_each(?1) c JOIN transactions t ON t.id = c.value ->> 'id'
    WHERE t.account_id = ?2 AND t.date = c.value ->> 'date' AND t.amount = c.value ->> 'amount'
      AND t.parent_id IS NULL AND t.reconciled = 0 AND t.cleared = 0)
  UPDATE transactions SET cleared = 1
  WHERE id IN (SELECT id FROM picked) OR (parent_id IS NOT NULL AND parent_id IN (SELECT id FROM picked))
  RETURNING parent_id AS parentId`

const ONCE = { unit: "once", interval: 1 } as const

/**
 * The single way the app records or re-dates an operation: what happens after today is not an
 * operation yet but a one-off schedule, confirmed by hand once it really happens (its day often
 * moves by one or two).
 */
export class Entries extends Context.Service<
  Entries,
  {
    record(input: TxInput): Effect.Effect<Recorded, DbError | Invalid | NotFound>
    /** Edits a transaction; moved after today, it is replaced by a one-off schedule. */
    amend(id: string, patch: TxPatch): Effect.Effect<Recorded, DbError | Invalid | NotFound>
    /**
     * Records the operations of a capture, in the order of the screen (newest first), and clears those already
     * there: all of it or nothing. An entry already recorded under its id is left as it is, so sending again
     * after a lost answer adds nothing twice.
     */
    recordMany(args: {
      accountId: string
      entries: ReadonlyArray<CaptureEntry>
      clear: ReadonlyArray<CaptureClear>
    }): Effect.Effect<{ added: number; cleared: number }, DbError | Invalid | NotFound>
  }
>()("runway/server/services/Entries") {
  static readonly layer = Layer.effect(
    Entries,
    Effect.gen(function* () {
      const db = yield* Db
      const settings = yield* Settings
      const transactionsService = yield* Transactions
      const schedulesService = yield* Schedules
      const payeesService = yield* Payees

      const isFuture = (date: string | undefined) =>
        date === undefined || !isDay(date) ? Effect.succeed(false) : settings.today.pipe(Effect.map((today) => date > today))

      /** The one-off schedule standing for `input`, with the payee and category a transaction would get. */
      const scheduleOf = Effect.fn("Entries.scheduleOf")(function* (input: TxInput) {
        if (input.splits?.length) return yield* new Invalid({ message: "Une opération ventilée ne peut pas être datée dans le futur" })
        const entry = yield* transactionsService.resolveEntry(input)
        return {
          name: null,
          payee: entry.payeeId ? { kind: "id", id: entry.payeeId } : { kind: "none" },
          accountId: input.accountId,
          categoryId: entry.categoryId,
          amount: input.amount,
          notes: entry.notes,
          recurrence: ONCE,
          startDate: input.date,
          autoPost: false,
        } satisfies ScheduleInput
      })

      const record = Effect.fn("Entries.record")(function* (input: TxInput) {
        if (!(yield* isFuture(input.date))) return { kind: "transaction", id: yield* transactionsService.create(input) } satisfies Recorded
        const id = yield* schedulesService.create(yield* scheduleOf(input))
        return { kind: "schedule", id, date: input.date } satisfies Recorded
      })

      const amend = Effect.fn("Entries.amend")(function* (id: string, patch: TxPatch) {
        if (!(yield* isFuture(patch.date))) {
          yield* transactionsService.update(id, patch)
          return { kind: "transaction", id } satisfies Recorded
        }
        const current = yield* db.use((orm) => orm.select().from(transactions).where(eq(transactions.id, id)).get())
        if (!current) return yield* new NotFound({ entity: "Opération", id })
        if (current.parentId || current.isParent || patch.splits?.length) {
          return yield* new Invalid({ message: "Une opération ventilée ne peut pas être datée dans le futur" })
        }
        if (current.reconciled) return yield* new Invalid({ message: "Une opération rapprochée ne peut pas être datée dans le futur" })
        if (current.startingBalance) return yield* new Invalid({ message: "Le solde initial ne peut pas être daté dans le futur" })

        // A transfer is planned from the side that carries its category: the budget side when the
        // other one is off budget.
        const mirror = current.transferId
          ? yield* db.use((orm) => orm.select().from(transactions).where(eq(transactions.id, current.transferId!)).get())
          : undefined
        const fromMirror =
          mirror !== undefined && patch.accountId === undefined && patch.payee === undefined && (yield* sidesOffBudget(current.accountId, mirror.accountId))
        const side = fromMirror ? mirror : current
        const amount = patch.amount === undefined ? side.amount : fromMirror ? -patch.amount : patch.amount
        const input: TxInput = {
          accountId: fromMirror ? side.accountId : (patch.accountId ?? current.accountId),
          date: patch.date!,
          amount,
          payee: fromMirror ? { kind: "transfer", accountId: current.accountId } : (patch.payee ?? (yield* payeeInputOf(current))),
          categoryId: patch.categoryId !== undefined ? patch.categoryId : side.categoryId,
          notes: patch.notes !== undefined ? patch.notes : side.notes,
        }
        const { id: scheduleId, statement } = yield* schedulesService.prepareCreate(yield* scheduleOf(input))
        yield* db.batch([statement, ...transactionsService.deleteStatements([id])])
        return { kind: "schedule", id: scheduleId, date: input.date } satisfies Recorded
      })

      const recordMany = Effect.fn("Entries.recordMany")(function* (args: {
        accountId: string
        entries: ReadonlyArray<CaptureEntry>
        clear: ReadonlyArray<CaptureClear>
      }) {
        const ids = args.entries.map((e) => e.id)
        if (new Set(ids).size !== ids.length) return yield* new Invalid({ message: "Une opération est envoyée deux fois" })
        const known = yield* db.use((_, d1) =>
          d1.prepare("SELECT id FROM transactions WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)).all<{ id: string }>(),
        )
        const recorded = new Set(known.results.map((r) => r.id))
        const entries = args.entries.filter((e) => !recorded.has(e.id))

        const payeeIds = yield* payeesService.resolveNames(entries.flatMap((e) => (e.payee.kind === "name" ? [e.payee.name] : [])))
        const payeeOf = (payee: TxPayeeInput): TxPayeeInput => {
          if (payee.kind !== "name") return payee
          const id = payeeIds.get(payee.name)
          return id === undefined ? { kind: "none" } : { kind: "id", id }
        }
        const prepared = yield* transactionsService.prepareMany(entries.map((e) => ({ ...e, accountId: args.accountId, payee: payeeOf(e.payee) })))
        const stamps = orderStamps(
          entries.map((_, i) => -i),
          yield* Clock.currentTimeMillis,
        )
        const rows = []
        for (const [i, result] of prepared.entries()) {
          if (Result.isFailure(result)) {
            const { failure } = result
            return yield* failure._tag === "Invalid" ? new Invalid({ message: `${entries[i]!.importedPayee || "Opération"} : ${failure.message}` }) : failure
          }
          // The other side of a transfer and the lines of a split share the stamp of their operation.
          rows.push(...result.success.rows.map((row) => ({ ...row, createdAt: stamps[i]! })))
        }

        const inserts = transactionInsertStatements(db.d1, rows)
        const clears = args.clear.length > 0 ? [db.d1.prepare(CLEAR_SQL).bind(JSON.stringify(args.clear), args.accountId)] : []
        if (inserts.length + clears.length === 0) return { added: 0, cleared: 0 }
        const results = yield* db.use((_, d1) => d1.batch<{ parentId: string | null }>([...inserts, ...clears]))
        const cleared = results.slice(inserts.length).flatMap((r) => r.results)
        return { added: entries.length, cleared: cleared.filter((r) => r.parentId === null).length }
      })

      /** True when `own` is off budget and `other` is not. */
      const sidesOffBudget = (own: string, other: string) =>
        db
          .use((orm) => orm.select({ id: accounts.id, offBudget: accounts.offBudget }).from(accounts))
          .pipe(
            Effect.map((rows) => {
              const offBudget = new Map(rows.map((a) => [a.id, a.offBudget]))
              return offBudget.get(own) === true && offBudget.get(other) === false
            }),
          )

      const payeeInputOf = (tx: typeof transactions.$inferSelect) =>
        tx.payeeId === null
          ? Effect.succeed<TxPayeeInput>({ kind: "none" })
          : db
              .use((orm) => orm.select().from(payees).where(eq(payees.id, tx.payeeId!)).get())
              .pipe(
                Effect.map((p): TxPayeeInput =>
                  p?.transferAccountId ? { kind: "transfer", accountId: p.transferAccountId } : { kind: "id", id: tx.payeeId! },
                ),
              )

      return Entries.of({ record, amend, recordMany })
    }),
  )
}
