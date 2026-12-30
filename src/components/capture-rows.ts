import { Schema } from "effect"
import type { AccountItem, PayeeName, RuleItem, ScheduleItem, TxRow } from "#data/types"
import { type CapturedRow, pairRows, type RowAction, rowAction, type RowChoice, type RowMatch, type RowToPair, scheduleSeenFrom } from "#domain/capture"
import { type Day, isDay } from "#domain/dates"
import { amountInput, parseAmount } from "#domain/money"
import { matchPayee } from "#domain/payee-match"
import { dto } from "#domain/rpc"
import { compileRules, type RuleOutcome, type RuleSubject } from "#domain/rules"
import { payeeLabel, PayeeValue } from "./pickers.ts"
import { SplitFields, splitInputs, splitState } from "./split-lines.ts"
import { payeeInputOf } from "./transactions.ts"

/** A line of a capture under review: what the AI read, and what was changed by hand. */
export const ReviewRow = Schema.Struct({
  id: Schema.String,
  captured: dto<CapturedRow>(),
  /** Empty until typed when the capture did not show it. */
  date: Schema.String,
  /** Signed, as typed. */
  amount: Schema.String,
  /** Null until chosen by hand: it is then worked out from the capture, the rules and the schedules. */
  payee: Schema.NullOr(PayeeValue),
  category: Schema.NullOr(Schema.Struct({ id: Schema.NullOr(Schema.String) })),
  ...SplitFields,
  choice: dto<RowChoice>(),
})
export type ReviewRow = typeof ReviewRow.Type

export const reviewRow = (captured: CapturedRow, id: string): ReviewRow => ({
  id,
  captured,
  date: captured.date ?? "",
  amount: amountInput(captured.amount),
  payee: null,
  category: null,
  lines: [],
  nextKey: 0,
  choice: "auto",
})

export type ReviewData = {
  readonly accountId: string
  readonly today: Day
  readonly accounts: ReadonlyArray<AccountItem>
  readonly payees: ReadonlyArray<PayeeName>
  readonly rules: ReadonlyArray<RuleItem>
  readonly transactions: ReadonlyArray<TxRow>
  readonly schedules: ReadonlyArray<ScheduleItem>
}

/** A row as shown, which is what gets recorded. */
export type ReviewedRow = {
  readonly row: ReviewRow
  readonly date: Day | null
  readonly amount: number | null
  readonly payee: PayeeValue
  readonly categoryId: string | null
  /** A transfer that stays inside or outside the budget: the server gives it no category. */
  readonly categoryLocked: boolean
  readonly match: RowMatch<TxRow, ScheduleItem>
  readonly action: RowAction
  /** Why the split lines can't be recorded as they stand. */
  readonly splitProblem: string | null
}

// The view works these out again at each keystroke, over thousands of payees.
const readPayees = new WeakMap<ReadonlyArray<PayeeName>, Map<string, PayeeName | null>>()
const payeeRead = (name: string, payees: ReadonlyArray<PayeeName>) => {
  const known = readPayees.get(payees) ?? new Map<string, PayeeName | null>()
  readPayees.set(payees, known)
  if (!known.has(name)) known.set(name, matchPayee(name, payees))
  return known.get(name) ?? null
}
const compiled = new WeakMap<ReadonlyArray<RuleItem>, (subject: RuleSubject) => RuleOutcome>()
const matcherOf = (rules: ReadonlyArray<RuleItem>) => {
  const matcher = compiled.get(rules) ?? compileRules(rules)
  compiled.set(rules, matcher)
  return matcher
}

const transferTo = (accountId: string, data: ReviewData): PayeeValue | null => {
  const account = data.accounts.find((a) => a.id === accountId)
  return account && accountId !== data.accountId ? { kind: "transfer", accountId, name: account.name } : null
}

const payeeById = (id: string | null, data: ReviewData): PayeeValue | null => {
  const payee = data.payees.find((p) => p.id === id)
  if (!payee) return null
  return payee.transferAccountId ? transferTo(payee.transferAccountId, data) : { kind: "id", id: payee.id, name: payee.name }
}

/** The payee of a schedule as this account sees it: received here, a planned transfer comes from the schedule's account. */
const scheduledPayee = (schedule: ScheduleItem, data: ReviewData) => {
  const other = scheduleSeenFrom(schedule, data.accountId, data.payees)?.transferAccountId
  return other ? transferTo(other, data) : payeeById(schedule.payeeId, data)
}

/** Chosen by hand first, then by a rule, then the category last used with the payee. */
const filled = (row: ReviewRow, schedule: ScheduleItem | null, data: ReviewData) => {
  const amount = parseAmount(row.amount)
  const name = row.captured.payee
  const known = name === null ? null : payeeRead(name, data.payees)
  const read: PayeeValue = name === null ? { kind: "none" } : known ? { kind: "id", id: known.id, name: known.name } : { kind: "name", name }
  const settled = row.payee ?? (schedule ? scheduledPayee(schedule, data) : null)
  const start = settled ?? read
  const rule: Partial<RuleOutcome> =
    start.kind === "transfer"
      ? {}
      : matcherOf(data.rules)({
          payeeName: payeeLabel(start) || null,
          importedPayee: row.captured.label,
          notes: null,
          amount: amount ?? 0,
          accountId: data.accountId,
        })
  const payee = settled ?? payeeById(rule.payeeId ?? null, data) ?? read
  const lastCategoryId = payee.kind === "id" ? (data.payees.find((p) => p.id === payee.id)?.lastCategoryId ?? null) : null
  const other = payee.kind === "transfer" ? data.accounts.find((a) => a.id === payee.accountId) : undefined
  const categoryLocked = other !== undefined && other.offBudget === data.accounts.find((a) => a.id === data.accountId)?.offBudget
  return {
    row,
    date: isDay(row.date) ? row.date : null,
    amount,
    payee,
    categoryId: categoryLocked ? null : row.category ? row.category.id : (rule.categoryId ?? lastCategoryId),
    categoryLocked,
  }
}

const toPair = ({ row, date, amount, payee }: ReturnType<typeof filled>): RowToPair => ({
  id: row.id,
  date,
  amount,
  pending: row.captured.pending,
  transferAccountId: payee.kind === "transfer" ? payee.accountId : null,
  choice: row.choice,
})

const splitProblem = (row: ReviewRow, amount: number | null, payee: PayeeValue) => {
  const { splitting, valid } = splitState(row.lines, amount)
  if (!splitting) return null
  return payee.kind === "transfer" ? "Un virement ne peut pas être ventilé" : valid ? null : "Ventilation à compléter"
}

export const reviewRows = (rows: ReadonlyArray<ReviewRow>, data: ReviewData): ReadonlyArray<ReviewedRow> => {
  let shown = rows.map((row) => filled(row, null, data))
  let matches = pairRows(shown.map(toPair), data)
  // An operation planned by hand takes the payee of its schedule, which may make it a transfer. The
  // schedules it is paired with don't depend on the payee: only the other side of a transfer does.
  const planned = shown.map(({ row }) => (row.payee === null ? (matches.get(row.id)?.schedule ?? null) : null))
  if (planned.some((schedule) => schedule !== null)) {
    shown = shown.map((r, i) => (planned[i] ? filled(r.row, planned[i], data) : r))
    matches = pairRows(shown.map(toPair), data)
  }
  return shown.map((r) => {
    const match = matches.get(r.row.id)!
    return { ...r, match, action: rowAction(toPair(r), match, data.today), splitProblem: splitProblem(r.row, r.amount, r.payee) }
  })
}

export const isKept = ({ action }: ReviewedRow) => action.kind !== "skip"

/** Still needs an answer before anything can be recorded. */
export const isBlocked = ({ action, splitProblem }: ReviewedRow) => action.kind === "blocked" || (action.kind === "add" && splitProblem !== null)

/** What the checkbox of a row asks for: the choice names the action itself, so that editing another row can't change it. */
export const toggledChoice = (id: string, rows: ReadonlyArray<ReviewRow>, data: ReviewData): RowChoice => {
  const now = reviewRows(rows, data).find((r) => r.row.id === id)
  if (!now || isKept(now)) return "skip"
  const proposed = reviewRows(
    rows.map((row) => (row.id === id ? { ...row, choice: "auto" as const } : row)),
    data,
  ).find((r) => r.row.id === id)?.action
  if (proposed?.kind === "clear") return { clear: proposed.id }
  return proposed?.kind === "skip" && (proposed.reason === "duplicate" || proposed.reason === "scheduled") ? "add" : "auto"
}

/** What `RecordCapture` takes. */
export const captureRequest = (rows: ReadonlyArray<ReviewedRow>, accountId: string) => ({
  accountId,
  entries: rows.flatMap(({ row, date, amount, payee, categoryId, action }) => {
    if (action.kind !== "add" || date === null || amount === null) return []
    const splitting = row.lines.length > 0
    return [
      {
        id: row.id,
        date,
        amount,
        payee: payeeInputOf(payee),
        categoryId: splitting ? null : categoryId,
        cleared: !row.captured.pending,
        importedPayee: row.captured.label,
        ...(splitting ? { splits: splitInputs(row.lines) } : {}),
      },
    ]
  }),
  clear: rows.flatMap(({ action, match }) =>
    action.kind === "clear" && match.transaction ? [{ id: action.id, date: match.transaction.date, amount: match.transaction.amount }] : [],
  ),
})
