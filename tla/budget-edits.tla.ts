// Model of edits to one budget cell made faster than the server answers: amounts typed in the cell,
// moves, "Tout remettre à zéro", and refreshes of the month made by other actions (a carryover saved,
// the window regaining focus). Transcribed by hand: edit it when the budget writes in src/data/commands.ts,
// their lane in src/data/Api.ts or saveBudget in src/pages/budget/BudgetPage.ts change.
// effect/ui semantics it relies on (Query.Patch, Command.Mode):
// - A Command's optimistic patch is applied over the server value from the moment it is issued, in issue
//   order. Nothing fetches the entry while a run with a patch on it is queued or running. After a success
//   the patch is held until a fetch of the entry lands; a failure drops it at once. Either end invalidates.
// - `queue` only orders the runs of one Command in one component; other runs start at once.
// Left out: other cells and months (each write touches one), the moments between a write and its answer
// (no fetch can start then: the run still holds its patch, or the lane holds the next one), and typing 0
// ("Tout remettre à zéro" writes it already; it would make the check ten times longer).

type Op = { kind: "set"; amount: number } | { kind: "move" } | { kind: "fill" }

const MAX_OPS = 3
// Budget writes go through one lane, in the order they were made (Api's IN_ORDER).
const LANE = true

let db = 0 // the cell's amount in the budgets table
let server = 0 // the cell's amount in the cached month, before patches
let ops: Array<{ op: Op; state: "pending" | "written" | "failed"; settled: boolean }> = []
let invalidated = false
// The fetch of the month in flight; `settles` are the runs written before it started.
let fetch: null | { read: number | null; settles: number[] } = null

const patched = (op: Op) => op.kind !== "fill"
const apply = (op: Op, value: number) => (op.kind === "set" ? op.amount : op.kind === "move" ? value + 1 : 0)

/** What the screen shows: the server value with every patch still live or held, in issue order. */
const shown = () =>
  ops.reduce(
    (value, o) => (patched(o.op) && (o.state === "pending" || (o.state === "written" && !o.settled)) ? apply(o.op, value) : value),
    server,
  )

const issue = (op: Op) => {
  if (ops.length >= MAX_OPS) return
  ops = [...ops, { op, state: "pending", settled: false }]
}

// --- What the user does --------------------------------------------------------------------------

/** Types an amount in the cell: saveBudget skips one equal to what the cell shows. */
export const typeAmount = (amount: 1 | 2) => {
  if (amount === shown()) return
  issue({ kind: "set", amount })
}

/** Types "+1": parseAmountChange applies it to the amount the cell shows. */
export const typeIncrease = () => issue({ kind: "set", amount: shown() + 1 })

/** Covers the cell with 1 from "À budgéter" (MoveMoneyDialog, another component). */
export const coverFromToBudget = () => issue({ kind: "move" })

/** "Tout remettre à zéro": FillBudget, no patch. */
export const fillZero = () => issue({ kind: "fill" })

/** Anything else that refreshes the month: a carryover saved, the window regaining focus. */
export const refreshElsewhere = () => {
  invalidated = true
}

// --- What the server and effect/ui do ------------------------------------------------------------

/** Run `i` may reach the server now: with the lane, only the oldest pending one; without, any whose Command queue is free. */
const mayWrite = (i: number) => {
  const o = ops[i]
  if (o === undefined || o.state !== "pending") return false
  const earlier = ops.slice(0, i).filter((e) => e.state === "pending")
  if (LANE) return earlier.length === 0
  // Without the lane, SetBudgetAmount in `queue` mode waits for the earlier amounts of the same cell only.
  return o.op.kind !== "set" || !earlier.some((e) => e.op.kind === "set")
}

/** The server writes run `i` and answers. */
export const write = (i: 0 | 1 | 2) => {
  if (!mayWrite(i)) return
  db = apply(ops[i]!.op, db)
  ops = ops.map((e, j) => (j === i ? { ...e, state: "written" } : e))
  invalidated = true
}

/** The server refuses run `i`. */
export const fail = (i: 0 | 1 | 2) => {
  if (!mayWrite(i)) return
  ops = ops.map((e, j) => (j === i ? { ...e, state: "failed" } : e))
  invalidated = true
}

export const fetchStart = () => {
  if (!invalidated || fetch !== null) return
  if (ops.some((o) => patched(o.op) && o.state === "pending")) return
  invalidated = false
  fetch = { read: null, settles: ops.flatMap((o, i) => (o.state === "written" ? [i] : [])) }
}

export const fetchRead = () => {
  if (fetch === null || fetch.read !== null) return
  fetch = { ...fetch, read: db }
}

export const fetchLand = () => {
  if (fetch === null || fetch.read === null) return
  server = fetch.read
  const settles = fetch.settles
  ops = ops.map((o, i) => (settles.includes(i) ? { ...o, settled: true } : o))
  fetch = null
}

// --- Properties ----------------------------------------------------------------------------------

const idle = () => ops.every((o) => o.state !== "pending") && fetch === null && !invalidated

/** Once nothing is pending, the database holds what the user's actions add up to, in their order, and the screen shows it. */
export const settledMatchesIntent = () => {
  if (!idle()) return true
  const intended = ops.filter((o) => o.state === "written").reduce((value, o) => apply(o.op, value), 0)
  return db === intended && shown() === db
}
