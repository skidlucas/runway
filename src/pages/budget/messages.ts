import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Overlay } from "#components/overlays"
import { FillMode, MoveTarget } from "#domain/rpcs/BudgetRpcs"

export const MoveMode = Schema.Literals(["cover", "transfer"])
/** "cover" brings money into the category, "transfer" sends some of it elsewhere. */
export type MoveMode = typeof MoveMode.Type

/** The dialog the budget shows over its table, if any. */
export const BudgetDialog = Schema.NullOr(
  Schema.Union([
    Schema.Struct({ kind: Schema.Literal("move"), categoryId: Schema.String, mode: MoveMode }),
    Schema.Struct({ kind: Schema.Literals(["edit", "mobileEdit"]), categoryId: Schema.String }),
    // Carries the name: the delete's refresh removes the category before the dialog has closed.
    Schema.Struct({ kind: Schema.Literal("delete"), categoryId: Schema.String, name: Schema.String }),
    Schema.Struct({ kind: Schema.Literals(["newCategory", "renameGroup"]), groupId: Schema.String }),
    Schema.Struct({ kind: Schema.Literal("newGroup") }),
  ]),
)
export type BudgetDialog = typeof BudgetDialog.Type

/** Where the budget editing goes after a cell: out of it, or on to the next or previous editable cell. */
export const EditStep = Schema.Literals(["close", "next", "prev"])

/** The cell to edit after another, with what its field starts from. */
export const EditTarget = Schema.NullOr(Schema.Struct({ categoryId: Schema.String, text: Schema.String }))
export type EditTarget = typeof EditTarget.Type

/** The budget field being edited: one at a time. */
export const BudgetInput = Html.ref("BudgetInput", "input")

/** The budget of each category, as a button, keyed by category id: the focus goes back to it after an edit. */
export const BudgetTrigger = Html.ref("BudgetTrigger", "button")

/** The available amount of each category, as a button, keyed by category id: the focus goes back to it after moving money. */
export const AvailableTrigger = Html.ref("AvailableTrigger", "button")

export const BudgetMessage = UiSchema.TaggedEnum({
  ChangedMonth: { month: Schema.String },
  SteppedMonth: { delta: Schema.Number },
  ToggledHidden: {},
  ChangedOverlay: { overlay: Overlay },
  OpenedDialog: { dialog: BudgetDialog },
  ClosedDialog: {},
  StartedEdit: { target: EditTarget },
  TypedBudget: { text: Schema.String },
  /** Enter, Tab or Shift+Tab in a budget field: an invalid amount keeps the field open. */
  CommittedBudget: { categoryId: Schema.String, budgeted: Schema.Number, moveTo: EditTarget },
  /** The field lost the focus: an invalid amount is dropped rather than trapping the focus. */
  BlurredBudget: { categoryId: Schema.String, budgeted: Schema.Number },
  CancelledEdit: { categoryId: Schema.String },
  SetBudget: { categoryId: Schema.String, amount: Schema.Number },
  Filled: { mode: FillMode, categoryIds: Schema.optional(Schema.Array(Schema.String)) },
  SetCarryover: { categoryId: Schema.String, carryover: Schema.Boolean },
  SetHidden: { id: Schema.String, hidden: Schema.Boolean },
  Reordered: { order: Schema.Array(Schema.Struct({ groupId: Schema.String, categoryIds: Schema.Array(Schema.String) })) },
  /** Money moved between `categoryId`, whose dialog asked for it, and somewhere else. */
  Moved: { categoryId: Schema.String, from: MoveTarget, to: MoveTarget, amount: Schema.Number },
  AddedTransaction: { categoryId: Schema.String },
  ViewedTransactions: { categoryId: Schema.String },
  CreatedStarter: {},
  SeededDemo: {},
  Toasted: { message: Schema.String },
  Retried: {},
})
export type BudgetMessage = typeof BudgetMessage.Type
