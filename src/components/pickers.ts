import { Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { UiSchema } from "effect/ui"
import type { View } from "effect/ui"
import { Html } from "effect/ui/html"
import { formatMoney } from "#domain/money"
import { compareIso } from "#domain/dates"
import { normalizeText } from "#domain/rules"
import { GetAccounts, GetCategories, GetPayeeNames } from "#data/queries"
import type { AccountItem, CategoryGroup, PayeeName } from "#data/types"
import { focusRef, scrollToId } from "./dom.ts"
import { ArrowLeftRight, Check, ChevronDown, Plus } from "./icons.ts"
import { Popover, Select } from "./overlays.ts"
import type { Overlay, PopoverCloseReason } from "./overlays.ts"
import { cx, Icon } from "./ui.ts"

type H<M> = Html.H<M>
type Content<M, R = never> = View.Input<M, R>

/** A query's value once it has one, kept while it refetches. */
export const dataOf = <A>(result: AsyncResult.AsyncResult<A, unknown>): A | undefined => Option.getOrUndefined(AsyncResult.value(result))

/** Every word of the search appears in the text, accents and case ignored. */
export const matchesSearch = (haystack: string, search: string) => {
  const text = normalizeText(haystack)
  return normalizeText(search)
    .split(" ")
    .every((part) => text.includes(part))
}

export const pickerTriggerClass =
  "flex h-8 w-full items-center gap-2 rounded-[8px] border border-line-control px-2.5 max-md:h-[44px] text-left outline-none hover:border-line-strong focus-visible:border-accent-line"
const inlineTriggerClass = "flex w-full items-center gap-1 truncate text-left outline-none"

export const commandInputClass = "h-9 w-full border-b border-line bg-transparent px-3 outline-none placeholder:text-faint"
export const commandListClass = "max-h-[300px] overflow-y-auto p-1"
export const commandItemClass =
  "flex cursor-default items-center gap-2 rounded-[6px] px-2 py-1.5 text-fg-2 data-[selected=true]:bg-hover data-[selected=true]:text-fg max-md:min-h-[44px]"
const groupHeadingClass = "px-2 pb-1 pt-2 text-[11px] font-medium text-faint"

// --- Command list --------------------------------------------------------------------

export type CommandItem<M, R = never> = {
  readonly key: string
  readonly pick: M
  readonly children: Content<M, R>
  readonly title?: string
}
export type CommandGroup<M, R = never> = { readonly heading?: string; readonly items: ReadonlyArray<CommandItem<M, R>> }

/**
 * A search field over a list of choices: typing filters (the caller does it, from `query`), the
 * arrows move the highlighted choice and Enter picks it, as a click does. `active` is the
 * highlighted choice's place in the whole list.
 */
export const CommandList = <M, R = never>(
  h: H<M>,
  options: {
    readonly id: string
    readonly query: string
    readonly onQuery: (query: string) => M
    readonly active: number
    readonly onActive: (index: number) => M
    readonly placeholder: string
    readonly groups: ReadonlyArray<CommandGroup<M, R>>
    readonly empty?: string
    /** Shown under the choices, such as how many more a narrower search would reveal. */
    readonly footer?: Content<M, R>
    /** Shown instead of the choices, such as a search still running. */
    readonly status?: Content<M, R>
    readonly class?: string
  },
) => {
  const items = options.groups.flatMap((g) => g.items)
  const active = Math.min(options.active, items.length - 1)
  const optionId = (i: number) => `${options.id}-opt-${i}`
  const move = (to: number) => (items.length === 0 ? undefined : options.onActive((to + items.length) % items.length))
  let index = 0
  const option = (item: CommandItem<M, R>) => {
    const i = index++
    return h.div
      .key(item.key)
      .attrs({ id: optionId(i), role: "option", "aria-selected": i === active ? "true" : "false", "data-selected": i === active ? "true" : "false" })
      .attrs(item.title ? { title: item.title } : {})
      .class(commandItemClass)
      .on("click", item.pick)
      .on("pointermove", () => (i === active ? undefined : options.onActive(i)))
      .children(item.children)
  }
  return h.div.class("flex flex-col", options.class).children(
    h.input
      .attrs({
        id: `${options.id}-input`,
        role: "combobox",
        "aria-expanded": "true",
        "aria-controls": `${options.id}-list`,
        "aria-autocomplete": "list",
        autocomplete: "off",
        autofocus: "",
        placeholder: options.placeholder,
        ...(active >= 0 ? { "aria-activedescendant": optionId(active) } : {}),
      })
      .class(commandInputClass)
      .value(options.query)
      .on("input", ({ value }) => options.onQuery(value))
      .on(
        "keydown",
        ({ key, composing }) => {
          if (composing) return undefined
          if (key === "ArrowDown") return move(active + 1)
          if (key === "ArrowUp") return move(active - 1)
          if (key === "Home") return move(0)
          if (key === "End") return move(items.length - 1)
          if (key === "Enter") return items[active]?.pick
          return undefined
        },
        { preventDefault: true },
      ),
    h.div
      .attrs({ id: `${options.id}-list`, role: "listbox" })
      .class(commandListClass)
      .children(
        options.status ??
          (items.length === 0
            ? h.div.class("px-2 py-3 text-muted").children(options.empty ?? "Aucun résultat")
            : options.groups.map((group, g) =>
                group.heading
                  ? h.div
                      .key(`g-${g}`)
                      .attrs({ role: "group", "aria-labelledby": `${options.id}-g-${g}` })
                      .children(h.div.attr("id", `${options.id}-g-${g}`).class(groupHeadingClass).children(group.heading), group.items.map(option))
                  : h.div.key(`g-${g}`).class("contents").children(group.items.map(option)),
              )),
        options.footer ?? null,
      ),
  )
}

/** The highlighted choice moved: keeps it in view. */
export const showActive = (id: string, index: number) => scrollToId(`${id}-opt-${index}`)

const PickerState = Schema.Struct({ open: Schema.Boolean, query: Schema.String, active: Schema.Number })
type PickerState = typeof PickerState.Type
const closed: PickerState = { open: false, query: "", active: 0 }

const PickerMessage = UiSchema.TaggedEnum({
  ChangedOpen: { open: Schema.Boolean },
  TypedQuery: { query: Schema.String },
  MovedActive: { index: Schema.Number },
  Picked: { value: Schema.Unknown },
  Escaped: {},
})
type PickerMessage = typeof PickerMessage.Type

const PickerTrigger = Html.ref("PickerTrigger", "button")

const pickerOverlay = (open: boolean): Overlay => (open ? { id: "picker", sub: null } : null)
const onPickerOverlay = (overlay: Overlay) => PickerMessage.ChangedOpen({ open: overlay !== null })
const onPickerClose = (reason: PopoverCloseReason) => (reason === "escape-key" ? PickerMessage.Escaped() : undefined)

const trigger = <M, R = never>(h: H<M>, variant: "field" | "inline", className: string | undefined, label: string, placeholder: string, icon?: Content<M, R>) =>
  h.button
    .attr("type", "button")
    .class(variant === "field" ? pickerTriggerClass : inlineTriggerClass, className)
    .children(
      icon ?? null,
      h.span.class("flex-1 truncate", !label && "text-faint").children(label || placeholder),
      variant === "field" ? Icon(h, ChevronDown, { size: 14, class: "shrink-0 text-faint" }) : null,
    )

/**
 * What an inline picker draws until it is pressed, the same as its closed trigger: a list of
 * rows draws this instead of hundreds of picker components, and mounts the one pressed, open.
 */
export const DormantPicker = <M>(
  h: H<M>,
  options: {
    readonly class?: string
    readonly triggerClass?: string
    readonly label: string
    readonly placeholder: string
    readonly transfer?: boolean
    readonly onPress: M
  },
) =>
  h.div.class(options.class).children(
    h.div
      .class("contents")
      .children(
        trigger(
          h,
          "inline",
          options.triggerClass,
          options.label,
          options.placeholder,
          options.transfer ? Icon(h, ArrowLeftRight, { size: 13, class: "shrink-0 text-muted" }) : undefined,
        )
          .attrs({ "aria-haspopup": "dialog", "aria-expanded": "false" })
          .on("click", options.onPress),
      ),
  )

/* oxlint-disable typescript/no-explicit-any -- shared by pickers whose updaters have different types. */
const pickerUpdate = <E>(toEvent: (value: unknown) => E) => ({
  ChangedOpen: ($: any, { open }: { open: boolean }) => $.evolve(open ? { open, query: "", active: 0 } : closed),
  TypedQuery: ($: any, { query }: { query: string }) => $.evolve({ query, active: 0 }),
  MovedActive: ($: any, { index }: { index: number }) => $.evolve({ active: index }).run(showActive("picker", index)),
  // In a dialog, removing the list drops the focus on the dialog before the kit can return it.
  Picked: ($: any, { value }: { value: unknown }) => $.evolve(closed).emit(toEvent(value)).run(focusRef(PickerTrigger)),
  Escaped: ($: any) => $.evolve(closed).run(focusRef(PickerTrigger)),
})
/* oxlint-enable typescript/no-explicit-any */

// --- Category ------------------------------------------------------------------------

export const CategoryPickerEvents = UiSchema.TaggedEnum({ Changed: { value: Schema.NullOr(Schema.String) } })

const CategoryPickerProps = Schema.Struct({
  value: Schema.NullOr(Schema.String),
  /** Categories that cannot be picked, such as the ones being deleted. */
  exclude: Schema.optional(Schema.Array(Schema.String)),
  /** What is available in each category, shown next to it. */
  available: Schema.optional(Schema.Record(Schema.String, Schema.Number)),
  allowNone: Schema.optional(Schema.Boolean),
  placeholder: Schema.optional(Schema.String),
  class: Schema.optional(Schema.String),
  triggerClass: Schema.optional(Schema.String),
  autoOpen: Schema.optional(Schema.Boolean),
  /** Needed with `autoOpen`, so closing the picker gives the focus back to its trigger. */
  triggerId: Schema.optional(Schema.String),
  variant: Schema.optional(Schema.Literals(["field", "inline"])),
  ariaLabel: Schema.optional(Schema.String),
})

export const categoryOptions = (groups: ReadonlyArray<CategoryGroup>, value: string | null, exclude?: ReadonlyArray<string>) =>
  groups
    .map((g) => ({ group: g, categories: g.categories.filter((c) => (!c.hidden || c.id === value) && !exclude?.includes(c.id)) }))
    .filter((g) => g.categories.length > 0)

export const CategoryPicker = Html.component({
  name: "CategoryPicker",
  props: CategoryPickerProps,
  model: PickerState,
  message: PickerMessage,
  events: CategoryPickerEvents,
  queries: { categories: { query: GetCategories, args: () => ({}) } },
}).make({
  init: ($) => ({ ...closed, open: $.props.autoOpen ?? false }),
  update: pickerUpdate((value) => CategoryPickerEvents.Changed({ value: value as string | null })) as never,
  view: (h, model) => {
    const props = h.props
    const groups = dataOf(h.queries.categories) ?? []
    const selected = groups.flatMap((g) => g.categories).find((c) => c.id === props.value)
    const variant = props.variant ?? "field"
    const pick = (value: string | null): PickerMessage => PickerMessage.Picked({ value })
    const commandGroups: Array<CommandGroup<PickerMessage>> = []
    if (model.open) {
      const none = (props.allowNone ?? true) && matchesSearch("Aucune catégorie non catégorisé", model.query)
      if (none) commandGroups.push({ items: [{ key: "__none", pick: pick(null), children: h.span.class("flex-1 text-muted").children("Aucune catégorie") }] })
      for (const { group, categories } of categoryOptions(groups, props.value, props.exclude)) {
        const matching = categories.filter((c) => matchesSearch(`${c.name} ${group.name}`, model.query))
        if (matching.length === 0) continue
        commandGroups.push({
          heading: group.name,
          items: matching.map((c) => {
            const amount = props.available?.[c.id]
            return {
              key: c.id,
              pick: pick(c.id),
              title: c.name,
              children: [
                h.span.class("flex-1 truncate").children(c.name),
                amount !== undefined && !c.isIncome
                  ? h.span.class("num text-[12px]", amount < 0 ? "text-negative" : "text-positive").children(formatMoney(amount))
                  : null,
                c.id === props.value ? Icon(h, Check, { size: 13, class: "text-accent-fg" }) : null,
              ],
            }
          }),
        })
      }
    }
    return h.div.class(props.class).children(
      Popover(h, {
        id: "picker",
        overlay: pickerOverlay(model.open),
        onOverlay: onPickerOverlay,
        onClose: onPickerClose,
        class: "w-[300px]",
        ...(props.triggerId === undefined ? {} : { triggerId: props.triggerId }),
        trigger: trigger(h, variant, props.triggerClass, selected?.name ?? "", props.placeholder ?? "Catégorie").ref(PickerTrigger).attrs({
          ...(props.ariaLabel ? { "aria-label": props.ariaLabel } : {}),
          ...(props.triggerId === undefined ? {} : { id: props.triggerId }),
        }),
        children: model.open
          ? CommandList(h, {
              id: "picker",
              query: model.query,
              onQuery: (query) => PickerMessage.TypedQuery({ query }),
              active: model.active,
              onActive: (index) => PickerMessage.MovedActive({ index }),
              placeholder: "Rechercher une catégorie",
              empty: "Aucune catégorie",
              groups: commandGroups,
            })
          : null,
      }),
    )
  },
})

// --- Payee ---------------------------------------------------------------------------

export const PayeeValue = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("none") }),
  Schema.Struct({ kind: Schema.Literal("id"), id: Schema.String, name: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("name"), name: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("transfer"), accountId: Schema.String, name: Schema.String }),
])
export type PayeeValue = typeof PayeeValue.Type

export const payeeLabel = (value: PayeeValue) => (value.kind === "none" ? "" : value.name)

export const MAX_PAYEE_OPTIONS = 50
const RECENT_PAYEES = 5

export const PayeePickerEvents = UiSchema.TaggedEnum({ Changed: { value: PayeeValue } })

type IndexedPayee = { readonly payee: PayeeName; readonly key: string }

// Imports can bring thousands of payees: their search keys and the last ones used are computed once per list.
const payeeIndex = new WeakMap<ReadonlyArray<PayeeName>, { readonly all: ReadonlyArray<IndexedPayee>; readonly recent: ReadonlySet<IndexedPayee> }>()
const indexPayees = (payees: ReadonlyArray<PayeeName>) => {
  let index = payeeIndex.get(payees)
  if (!index) {
    const all = payees.filter((p) => !p.transferAccountId).map((payee) => ({ payee, key: normalizeText(payee.name) }))
    const used = all.filter((p) => p.payee.lastUsed !== null).sort((a, b) => compareIso(b.payee.lastUsed ?? "", a.payee.lastUsed ?? ""))
    index = { all, recent: new Set(used.slice(0, RECENT_PAYEES)) }
    payeeIndex.set(payees, index)
  }
  return index
}

export const PayeePicker = Html.component({
  name: "PayeePicker",
  props: Schema.Struct({
    value: PayeeValue,
    currentAccountId: Schema.optional(Schema.String),
    class: Schema.optional(Schema.String),
    triggerClass: Schema.optional(Schema.String),
    placeholder: Schema.optional(Schema.String),
    variant: Schema.optional(Schema.Literals(["field", "inline"])),
    /** Offers the other accounts, to turn the operation into a transfer. */
    transfers: Schema.optional(Schema.Boolean),
    ariaLabel: Schema.optional(Schema.String),
    autoOpen: Schema.optional(Schema.Boolean),
    /** Needed with `autoOpen`, so closing the picker gives the focus back to its trigger. */
    triggerId: Schema.optional(Schema.String),
  }),
  model: PickerState,
  message: PickerMessage,
  events: PayeePickerEvents,
  queries: {
    payees: { query: GetPayeeNames, args: () => ({}) },
    accounts: { query: GetAccounts, args: () => ({}) },
  },
}).make({
  init: ($) => ({ ...closed, open: $.props.autoOpen ?? false }),
  update: pickerUpdate((value) => PayeePickerEvents.Changed({ value: value as PayeeValue })) as never,
  view: (h, model) => {
    const props = h.props
    const label = payeeLabel(props.value)
    const variant = props.variant ?? "field"
    const pick = (value: PayeeValue): PickerMessage => PickerMessage.Picked({ value })
    const groups: Array<CommandGroup<PickerMessage>> = []
    let hidden = 0
    const payees = dataOf(h.queries.payees)
    if (model.open) {
      const { all: indexed, recent } = indexPayees(payees ?? [])
      const search = model.query.trim()
      const needle = normalizeText(search)
      const parts = needle.split(" ").filter(Boolean)
      const matches = indexed.filter((p) => (parts.length === 0 ? !recent.has(p) : parts.every((part) => p.key.includes(part))))
      const exact = needle !== "" && indexed.some((p) => p.key === needle)
      const option = ({ payee }: IndexedPayee): CommandItem<PickerMessage> => ({
        key: payee.id,
        pick: pick({ kind: "id", id: payee.id, name: payee.name }),
        title: payee.name,
        children: [
          h.span.class("flex-1 truncate").children(payee.name),
          props.value.kind === "id" && props.value.id === payee.id ? Icon(h, Check, { size: 13, class: "text-accent-fg" }) : null,
        ],
      })
      const items = matches.slice(0, MAX_PAYEE_OPTIONS).map(option)
      // Last, so Enter after a few letters picks the payee they match rather than creating a new one,
      // and only once the list is there to tell which of the two it is.
      if (payees && search && !exact)
        items.push({
          key: "__create",
          pick: pick({ kind: "name", name: search }),
          children: [Icon(h, Plus, { size: 13, class: "text-muted" }), h.span.children("Créer « ", h.span.class("text-fg").children(search), " »")],
        })
      hidden = Math.max(0, matches.length - MAX_PAYEE_OPTIONS)
      const showRecent = parts.length === 0 && recent.size > 0
      if (showRecent) groups.push({ heading: "Récents", items: [...recent].map(option) })
      if (items.length > 0) groups.push(showRecent ? { heading: "Autres", items } : { items })
      const transfers =
        props.transfers === false
          ? []
          : (dataOf(h.queries.accounts) ?? []).filter(
              (a: AccountItem) =>
                !a.closed && a.id !== props.currentAccountId && parts.every((part) => normalizeText(`virement ${a.name}`).includes(part)),
            )
      if (transfers.length > 0)
        groups.push({
          heading: "Virement vers / depuis",
          items: transfers.map((a) => ({
            key: `transfer ${a.id}`,
            pick: pick({ kind: "transfer", accountId: a.id, name: a.name }),
            title: a.name,
            children: [Icon(h, ArrowLeftRight, { size: 13, class: "text-muted" }), h.span.class("flex-1 truncate").children(a.name)],
          })),
        })
    }
    return h.div.class(props.class).children(
      Popover(h, {
        id: "picker",
        overlay: pickerOverlay(model.open),
        onOverlay: onPickerOverlay,
        onClose: onPickerClose,
        class: "w-[320px]",
        ...(props.triggerId === undefined ? {} : { triggerId: props.triggerId }),
        trigger: trigger(
          h,
          variant,
          props.triggerClass,
          label,
          props.placeholder ?? "Bénéficiaire",
          props.value.kind === "transfer" ? Icon(h, ArrowLeftRight, { size: 13, class: "shrink-0 text-muted" }) : undefined,
        )
          .ref(PickerTrigger)
          .attrs({
            ...(props.ariaLabel ? { "aria-label": props.ariaLabel } : {}),
            ...(props.triggerId === undefined ? {} : { id: props.triggerId }),
          }),
        children: model.open
          ? CommandList(h, {
              id: "picker",
              query: model.query,
              onQuery: (query) => PickerMessage.TypedQuery({ query }),
              active: model.active,
              onActive: (index) => PickerMessage.MovedActive({ index }),
              placeholder: "Nom du bénéficiaire",
              empty: payees ? "Aucun bénéficiaire" : "Chargement…",
              groups,
              footer:
                hidden > 0 ? h.p.class("px-2 py-1.5 text-[12px] text-faint").children(`Affine la recherche pour voir les ${hidden} autres`) : null,
            })
          : null,
      }),
    )
  },
})

// --- Account -------------------------------------------------------------------------

/** The open accounts, and the chosen one even if it is closed. */
export const AccountSelect = <M>(
  h: H<M>,
  options: {
    readonly id: string
    readonly overlay: Overlay
    readonly onOverlay: (overlay: Overlay) => M
    readonly accounts: ReadonlyArray<AccountItem>
    readonly value: string
    readonly onChange: (id: string) => M
    readonly class?: string
    readonly triggerId?: string
  },
) =>
  Select(h, {
    id: options.id,
    overlay: options.overlay,
    onOverlay: options.onOverlay,
    value: options.value,
    onChange: (id) => options.onChange(id),
    options: options.accounts.filter((a) => !a.closed || a.id === options.value).map((a) => ({ value: a.id, label: a.name })),
    ariaLabel: "Compte",
    ...(options.class ? { class: options.class } : {}),
    ...(options.triggerId ? { triggerId: options.triggerId } : {}),
  })

export { cx }
