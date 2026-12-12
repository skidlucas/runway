import { CalendarClock, Check, CheckCheck, Copy, Pencil, SkipForward, Split, Trash2, Wand2 } from "#components/icons"
import type { MenuEntry } from "#components/overlays"
import type { ScheduledRow, TxRow } from "#data/types"
import { RegisterMessage } from "./messages.ts"
import type { Suggestion } from "./messages.ts"

/** The actions on an operation, in its menu and its context menu, on a computer and on a phone. */
export const rowActions = (tx: TxRow): ReadonlyArray<MenuEntry<RegisterMessage>> => {
  const open = (kind: "edit" | "schedule") => RegisterMessage.OpenedDialog({ dialog: { kind, id: tx.id } })
  // The rule's dialog keeps a copy of the operation: making the rule can recategorize it out of the list.
  const rule = RegisterMessage.OpenedDialog({
    dialog: { kind: "ruleDraft", payeeName: tx.payeeName, importedPayee: tx.importedPayee, categoryId: tx.categoryId },
  })
  return [
    { label: "Modifier…", icon: Pencil, msg: open("edit") },
    { label: "Ventiler…", icon: Split, msg: open("edit"), disabled: !!tx.transferAccountId },
    { label: "Dupliquer", icon: Copy, msg: RegisterMessage.Duplicated({ id: tx.id }) },
    { label: "Toujours catégoriser ainsi…", icon: Wand2, msg: rule, disabled: !tx.payeeName },
    { label: "Rendre récurrente…", icon: CalendarClock, msg: open("schedule") },
    { label: tx.cleared ? "Dépointer" : "Pointer", icon: CheckCheck, msg: RegisterMessage.ToggledCleared({ id: tx.id }), disabled: tx.reconciled },
    { separator: true },
    { label: "Supprimer", icon: Trash2, danger: true, msg: RegisterMessage.Deleted({ ids: [tx.id] }), disabled: !!tx.parentId },
  ]
}

/** The actions on the next occurrence of a schedule shown among the operations. */
export const scheduledActions = (row: ScheduledRow): ReadonlyArray<MenuEntry<RegisterMessage>> => [
  { label: "Enregistrer", icon: Check, msg: RegisterMessage.PostedSchedule({ scheduleId: row.scheduleId }) },
  {
    label: "Passer",
    icon: SkipForward,
    msg: RegisterMessage.OpenedDialog({ dialog: { kind: "skip", scheduleId: row.scheduleId, name: row.name } }),
  },
]

/** Suggestions at or above this confidence are accepted together. */
export const CONFIDENT = 0.8

/**
 * The payee that most accepted suggestions share, when they all agree on one category:
 * that agreement is what makes a payee → category rule worth proposing.
 */
export const ruleCandidate = (accepted: ReadonlyArray<Suggestion>, rows: ReadonlyArray<TxRow>) => {
  const rowById = new Map(rows.map((r) => [r.id, r]))
  const byPayee = new Map<string, { row: TxRow; categories: Set<string>; count: number }>()
  for (const s of accepted) {
    const row = rowById.get(s.transactionId)
    const key = row?.payeeName ?? row?.importedPayee
    if (!row || !key) continue
    const entry = byPayee.get(key) ?? { row, categories: new Set<string>(), count: 0 }
    entry.categories.add(s.categoryId)
    entry.count++
    byPayee.set(key, entry)
  }
  const best = [...byPayee.values()].filter((e) => e.categories.size === 1 && e.count >= 2).sort((a, b) => b.count - a.count)[0]
  return best ? { payeeName: best.row.payeeName, importedPayee: best.row.importedPayee, categoryId: [...best.categories][0]! } : null
}
