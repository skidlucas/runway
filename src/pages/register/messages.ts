import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AccountDialogState } from "#components/account-dialogs"
import { Overlay } from "#components/overlays"
import { PayeeValue } from "#components/pickers"
import { EditorDraft, TransactionChange } from "#components/transaction-editor"

/** The dialog the register shows over its list, if any. Operations are named by id. */
export const RegisterDialog = Schema.NullOr(
  Schema.Union([
    Schema.Struct({ kind: Schema.Literals(["edit", "schedule"]), id: Schema.String }),
    // An edit the server did not save, shown again with what was typed. `key` tells two of the same operation apart.
    Schema.Struct({ kind: Schema.Literal("retry"), id: Schema.String, key: Schema.String, draft: EditorDraft }),
    Schema.Struct({
      kind: Schema.Literal("ruleDraft"),
      payeeName: Schema.NullOr(Schema.String),
      importedPayee: Schema.NullOr(Schema.String),
      categoryId: Schema.NullOr(Schema.String),
    }),
    Schema.Struct({ kind: Schema.Literal("skip"), scheduleId: Schema.String, name: Schema.String }),
    Schema.Struct({ kind: Schema.Literal("account"), state: AccountDialogState }),
  ]),
)
export type RegisterDialog = typeof RegisterDialog.Type

/** A category the AI proposes for an uncategorized operation, until it is accepted or rejected. */
export const Suggestion = Schema.Struct({ transactionId: Schema.String, categoryId: Schema.String, confidence: Schema.Number })
export type Suggestion = typeof Suggestion.Type

/** A row of the phone list pushed aside to show its actions. */
export const Swipe = Schema.NullOr(
  Schema.Struct({ id: Schema.String, offset: Schema.Number, startX: Schema.Number, startY: Schema.Number, base: Schema.Number, dragging: Schema.Boolean }),
)
export type Swipe = typeof Swipe.Type

/** The editable cell of the desktop register whose field is drawn for real; the others are drawn as plain buttons. */
export const ActiveCell = Schema.NullOr(
  Schema.Struct({
    id: Schema.String,
    field: Schema.Literals(["date", "payee", "category", "amount", "menu"]),
    /** Until the field has mounted: it opens as it mounts, and only then. */
    opening: Schema.Boolean,
  }),
)
export type ActiveCell = typeof ActiveCell.Type

export const RemovableFilter = Schema.Literals(["categoryId", "month", "uncategorized"])

export const SearchField = Html.ref("RegisterSearch", "input")

export const RegisterMessage = UiSchema.TaggedEnum({
  TypedSearch: { text: Schema.String },
  FocusedSearch: {},
  RemovedFilter: { filter: RemovableFilter },
  ClearedSearch: {},
  ChangedFilters: {},
  ToggledRow: { id: Schema.String, checked: Schema.Boolean },
  ToggledAll: { checked: Schema.Boolean },
  ClearedSelection: {},
  ToggledExpanded: { id: Schema.String },
  ChangedOverlay: { overlay: Overlay },
  ActivatedCell: { cell: ActiveCell },
  OpenedCell: {},
  OpenedDialog: { dialog: RegisterDialog },
  ClosedDialog: {},
  Scrolled: { last: Schema.Number, atEnd: Schema.Boolean },
  LoadedMore: {},
  // Edits in the rows
  ChangedPayee: { id: Schema.String, payee: PayeeValue },
  ChangedCategory: { id: Schema.String, categoryId: Schema.NullOr(Schema.String) },
  ChangedAmount: { id: Schema.String, text: Schema.String },
  ChangedDate: { id: Schema.String, day: Schema.String },
  ToggledCleared: { id: Schema.String },
  Duplicated: { id: Schema.String },
  Deleted: { ids: Schema.Array(Schema.String) },
  DeletedFromEditor: { id: Schema.String },
  SubmittedEditor: { change: TransactionChange, draft: EditorDraft },
  FailedEditor: { id: Schema.String, draft: EditorDraft },
  DeletedDone: { undoId: Schema.String, count: Schema.Number },
  // Selection
  BulkCategory: { categoryId: Schema.NullOr(Schema.String) },
  BulkCleared: { cleared: Schema.Boolean },
  BulkDone: { message: Schema.NullOr(Schema.String) },
  // Schedules due soon
  PostedSchedule: { scheduleId: Schema.String },
  ConfirmedSkip: { scheduleId: Schema.String },
  // Category suggestions
  AskedSuggestions: {},
  GotSuggestions: { suggestions: Schema.Array(Suggestion) },
  Accepted: { ids: Schema.Array(Schema.String) },
  AcceptedGroup: {},
  Dismissed: { id: Schema.String },
  ClearedSuggestions: {},
  // Phone list
  SwipeStarted: { id: Schema.String, x: Schema.Number, y: Schema.Number },
  SwipeMoved: { x: Schema.Number, y: Schema.Number },
  SwipeEnded: {},
  TappedRow: { id: Schema.String },
  // Account
  SetAccountClosed: { id: Schema.String, closed: Schema.Boolean },
  RemovedAccount: {},
  AddedTransaction: {},
  Toasted: { message: Schema.String },
  Retried: {},
})
export type RegisterMessage = typeof RegisterMessage.Type
