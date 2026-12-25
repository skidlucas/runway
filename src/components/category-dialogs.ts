import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import type { View } from "effect/ui"
import { Html } from "effect/ui/html"
import { act, CreateCategory, CreateCategoryGroup, DeleteCategory, DeleteCategoryGroup, UpdateCategory, UpdateCategoryGroup } from "#data/commands"
import { GetCategories } from "#data/queries"
import { Confirm, Dialog, Overlay, Select } from "./overlays.ts"
import { CategoryPicker, dataOf } from "./pickers.ts"
import { toastThen } from "./toast.ts"
import { Button, Field, Input } from "./ui.ts"

type H<M> = Html.H<M>

const Closed = UiSchema.TaggedEnum({ Closed: {} })

// --- Name dialogs --------------------------------------------------------------------

const NameMessage = UiSchema.TaggedEnum({ Typed: { name: Schema.String }, Submitted: {}, Saved: {}, Announced: {}, Cancelled: {} })
type NameMessage = typeof NameMessage.Type

const nameDialog = (
  h: H<NameMessage>,
  options: {
    readonly title: string
    readonly action: string
    readonly name: string
    readonly pending: boolean
    readonly extra?: View.Input<NameMessage, never>
  },
) =>
  Dialog(h, {
    open: true,
    onClose: NameMessage.Cancelled(),
    title: options.title,
    width: 400,
    body: h.form
      .class("flex flex-col gap-3 px-5 py-4")
      .on("submit", NameMessage.Submitted())
      .children(
        Field(h, {
          label: "Nom",
          children: Input(h)
            .attr("autofocus", "")
            .value(options.name)
            .on("input", ({ value }) => NameMessage.Typed({ name: value })),
        }),
        options.extra ?? null,
        h.button.attrs({ type: "submit", hidden: "" }),
      ),
    footer: [
      h.span,
      Button(h, { variant: "primary", disabled: options.name.trim() === "", loading: options.pending })
        .on("click", NameMessage.Submitted())
        .children(options.action),
    ],
  })

export const NewGroupDialog = Html.component({
  name: "NewGroupDialog",
  model: Schema.Struct({ name: Schema.String }),
  message: NameMessage,
  events: Closed,
}).make({
  init: () => ({ name: "" }),
  update: {
    Typed: ($, { name }) => $.evolve({ name }),
    Submitted: ($) =>
      $.model.name.trim() === ""
        ? $.model
        : $.run(CreateCategoryGroup.make({ name: $.model.name }).pipe(act(() => NameMessage.Saved(), { awaitRefresh: false }))),
    Saved: ($) => $.run(toastThen("Groupe créé", NameMessage.Announced())),
    Announced: ($) => $.emit(Closed.Closed()),
    Cancelled: ($) => $.emit(Closed.Closed()),
  },
  view: (h, m) => nameDialog(h, { title: "Nouveau groupe", action: "Créer", name: m.name, pending: h.isRunning(CreateCategoryGroup) }),
})

export const RenameGroupDialog = Html.component({
  name: "RenameGroupDialog",
  props: Schema.Struct({ id: Schema.String, name: Schema.String }),
  model: Schema.Struct({ name: Schema.String }),
  message: NameMessage,
  events: Closed,
}).make({
  init: ($) => ({ name: $.props.name }),
  update: {
    Typed: ($, { name }) => $.evolve({ name }),
    Submitted: ($) =>
      $.model.name.trim() === ""
        ? $.model
        : $.run(UpdateCategoryGroup.make({ id: $.props.id, name: $.model.name }).pipe(act(() => NameMessage.Saved(), { awaitRefresh: false }))),
    Saved: ($) => $.emit(Closed.Closed()),
    Announced: ($) => $.emit(Closed.Closed()),
    Cancelled: ($) => $.emit(Closed.Closed()),
  },
  view: (h, m) => nameDialog(h, { title: "Renommer le groupe", action: "Enregistrer", name: m.name, pending: h.isRunning(UpdateCategoryGroup) }),
})

export const NewCategoryDialog = Html.component({
  name: "NewCategoryDialog",
  props: Schema.Struct({ groupId: Schema.String, groupName: Schema.String }),
  model: Schema.Struct({ name: Schema.String }),
  message: NameMessage,
  events: Closed,
}).make({
  init: () => ({ name: "" }),
  update: {
    Typed: ($, { name }) => $.evolve({ name }),
    Submitted: ($) =>
      $.model.name.trim() === ""
        ? $.model
        : $.run(CreateCategory.make({ groupId: $.props.groupId, name: $.model.name }).pipe(act(() => NameMessage.Saved(), { awaitRefresh: false }))),
    Saved: ($) => $.run(toastThen("Catégorie créée", NameMessage.Announced())),
    Announced: ($) => $.emit(Closed.Closed()),
    Cancelled: ($) => $.emit(Closed.Closed()),
  },
  view: (h, m) => nameDialog(h, { title: `Nouvelle catégorie dans ${h.props.groupName}`, action: "Créer", name: m.name, pending: h.isRunning(CreateCategory) }),
})

// --- Edit a category -----------------------------------------------------------------

const EditMessage = UiSchema.TaggedEnum({
  Typed: { name: Schema.String },
  PickedGroup: { groupId: Schema.String },
  ChangedOverlay: { overlay: Overlay },
  Submitted: {},
  Saved: {},
  Cancelled: {},
})

/** Renames a category or moves it to another group of the same kind (expenses or income). */
export const EditCategoryDialog = Html.component({
  name: "EditCategoryDialog",
  props: Schema.Struct({ id: Schema.String, name: Schema.String, groupId: Schema.String, isIncome: Schema.Boolean }),
  model: Schema.Struct({ name: Schema.String, groupId: Schema.String, overlay: Overlay }),
  message: EditMessage,
  events: Closed,
  queries: { categories: { query: GetCategories, args: () => ({}) } },
}).make({
  init: ($) => ({ name: $.props.name, groupId: $.props.groupId, overlay: null }),
  update: {
    Typed: ($, { name }) => $.evolve({ name }),
    PickedGroup: ($, { groupId }) => $.evolve({ groupId }),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    Submitted: ($) => {
      const { name, groupId } = $.model
      if (name.trim() === "") return $.model
      return $.run(
        UpdateCategory.make({
          id: $.props.id,
          ...(name !== $.props.name ? { name } : {}),
          ...(groupId !== $.props.groupId ? { groupId } : {}),
        }).pipe(act(() => EditMessage.Saved(), { awaitRefresh: false })),
      )
    },
    Saved: ($) => $.emit(Closed.Closed()),
    Cancelled: ($) => $.emit(Closed.Closed()),
  },
  view: (h, m) => {
    const groups = (dataOf(h.queries.categories) ?? []).filter((g) => g.isIncome === h.props.isIncome)
    return Dialog(h, {
      open: true,
      onClose: EditMessage.Cancelled(),
      title: "Modifier la catégorie",
      width: 400,
      body: h.form
        .class("flex flex-col gap-3 px-5 py-4")
        .on("submit", EditMessage.Submitted())
        .children(
          Field(h, {
            label: "Nom",
            children: Input(h)
              .attr("autofocus", "")
              .value(m.name)
              .on("input", ({ value }) => EditMessage.Typed({ name: value })),
          }),
          Field(h, {
            label: "Groupe",
            children: Select(h, {
              id: "group",
              overlay: m.overlay,
              onOverlay: (overlay) => EditMessage.ChangedOverlay({ overlay }),
              value: m.groupId,
              onChange: (groupId) => EditMessage.PickedGroup({ groupId }),
              options: groups.map((g) => ({ value: g.id, label: g.name })),
              ariaLabel: "Groupe",
            }),
          }),
          h.button.attrs({ type: "submit", hidden: "" }),
        ),
      footer: [
        h.span,
        Button(h, { variant: "primary", disabled: m.name.trim() === "", loading: h.isRunning(UpdateCategory) })
          .on("click", EditMessage.Submitted())
          .children("Enregistrer"),
      ],
    })
  },
})

// --- Delete --------------------------------------------------------------------------

const DeleteMessage = UiSchema.TaggedEnum({
  PickedTarget: { target: Schema.NullOr(Schema.String) },
  Confirmed: {},
  Deleted: {},
  Announced: {},
  Cancelled: {},
})

/** Deletes a category or a group of them after picking where their operations, budgets and rules go. */
export const DeleteCategoriesDialog = Html.component({
  name: "DeleteCategoriesDialog",
  props: Schema.Struct({
    kind: Schema.Literals(["category", "group"]),
    id: Schema.String,
    title: Schema.String,
    description: Schema.String,
    exclude: Schema.Array(Schema.String),
  }),
  model: Schema.Struct({ target: Schema.NullOr(Schema.String) }),
  message: DeleteMessage,
  events: Closed,
}).make({
  init: () => ({ target: null }),
  update: {
    PickedTarget: ($, { target }) => $.evolve({ target }),
    Confirmed: ($) => {
      const args = { id: $.props.id, reassignTo: $.model.target }
      const done = act(() => DeleteMessage.Deleted(), { awaitRefresh: false })
      return $.run($.props.kind === "group" ? DeleteCategoryGroup.make(args).pipe(done) : DeleteCategory.make(args).pipe(done))
    },
    Deleted: ($) => $.run(toastThen("Supprimé", DeleteMessage.Announced())),
    Announced: ($) => $.emit(Closed.Closed()),
    Cancelled: ($) => $.emit(Closed.Closed()),
  },
  view: (h, m) =>
    Confirm(h, {
      open: true,
      onClose: DeleteMessage.Cancelled(),
      onConfirm: DeleteMessage.Confirmed(),
      title: h.props.title,
      description: h.props.description,
      pending: h.isRunning(DeleteCategory) || h.isRunning(DeleteCategoryGroup),
      body: h.div.class("px-5 py-4").children(
        Field(h, {
          label: "Transférer vers",
          children: CategoryPicker(h, {
            key: "target",
            props: { value: m.target, exclude: h.props.exclude, placeholder: "Aucune (laisser sans catégorie)" },
            onEmit: ({ value }) => DeleteMessage.PickedTarget({ target: value }),
          }),
        }),
      ),
    }),
})
