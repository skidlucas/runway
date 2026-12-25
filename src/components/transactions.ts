import { Html } from "effect/ui/html"
import type { CategoryGroup, Recorded, TxRow } from "#data/types"
import { formatDayShort } from "#domain/dates"
import { Lock } from "./icons.ts"
import type { PayeeValue } from "./pickers.ts"
import { Icon } from "./ui.ts"

export const payeeValueOf = (tx: Pick<TxRow, "payeeId" | "payeeName" | "transferAccountId">): PayeeValue =>
  tx.transferAccountId
    ? { kind: "transfer", accountId: tx.transferAccountId, name: tx.payeeName ?? "" }
    : tx.payeeId
      ? { kind: "id", id: tx.payeeId, name: tx.payeeName ?? "" }
      : // An operation just entered with a new payee, which gets its id from the server.
        tx.payeeName
        ? { kind: "name", name: tx.payeeName }
        : { kind: "none" }

export const categoryNameOf = (groups: ReadonlyArray<CategoryGroup>, id: string | null) =>
  id === null ? null : (groups.flatMap((g) => g.categories).find((c) => c.id === id)?.name ?? null)

export const payeeInputOf = (value: PayeeValue) =>
  value.kind === "none"
    ? ({ kind: "none" } as const)
    : value.kind === "id"
      ? ({ kind: "id", id: value.id } as const)
      : value.kind === "transfer"
        ? ({ kind: "transfer", accountId: value.accountId } as const)
        : ({ kind: "name", name: value.name } as const)

/** The toast of a save: `otherwise` for a transaction, a word on the schedule it became when dated in the future. */
export const recordedMessage = (recorded: Recorded, otherwise: string, scheduled = "Échéance créée pour le") =>
  recorded.kind === "schedule" ? `${scheduled} ${formatDayShort(recorded.date)}` : otherwise

/** An operation that still waits for a category: neither a transfer, a split nor off budget. */
export const needsCategory = (tx: TxRow) => !tx.categoryId && !tx.transferAccountId && !tx.isParent && !tx.offBudget

/** What the category column says of an operation that has no category to pick. */
export const categoryLabel = (tx: TxRow) =>
  tx.isParent ? "Ventilée" : tx.transferAccountId && !tx.categoryId ? "Virement" : tx.offBudget ? "Hors budget" : (tx.categoryName ?? "À catégoriser")

/**
 * The ids a deletion takes off the registers at once: the operations and, for a transfer, the
 * mirror operation on the other account, which the server deletes with it.
 */
export const deletedRowIds = (ids: ReadonlyArray<string>, rows: ReadonlyArray<TxRow>) => {
  const wanted = new Set(ids)
  const mirrors = rows.flatMap((r) => (wanted.has(r.id) && r.transferId ? [r.transferId] : []))
  return [...ids, ...mirrors]
}

/** A filled dot for a cleared operation, a hollow one otherwise, a lock once reconciled. */
export const ClearedMark = <M>(h: Html.H<M>, tx: Pick<TxRow, "cleared" | "reconciled">) =>
  tx.reconciled
    ? Icon(h, Lock, { size: 11, class: "text-faint" })
    : h.span.class("h-2 w-2 rounded-full border", tx.cleared ? "border-positive bg-positive" : "border-control-off")
