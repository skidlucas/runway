import type { View } from "effect/ui"
import { Html } from "effect/ui/html"
import { RadioGroup, Tabs as KitTabs } from "effect/ui/kit"
import { formatDayShort } from "#domain/dates"
import { formatMoney } from "#domain/money"
import { KeepFocusOnPage, SelectedTabInView } from "./dom.ts"
import { Check, Search, Upload, X } from "./icons.ts"
import type { IconNode } from "./icons.ts"

type H<M> = Html.H<M>

export const cx = Html.classNames

/**
 * Widens a small control's tap area on touch screens to at least 44px each way, centred on it,
 * without moving the layout. In px, not rem: the root font is smaller on phones. Not for
 * absolutely positioned elements.
 */
export const touchHitArea =
  "relative max-md:after:absolute max-md:after:left-1/2 max-md:after:top-1/2 max-md:after:h-[max(100%,44px)] max-md:after:w-[max(100%,44px)] max-md:after:-translate-x-1/2 max-md:after:-translate-y-1/2"

/** The headline amount at the top of a page. */
export const heroAmountClass = "display whitespace-nowrap text-[34px] leading-tight max-md:text-[40px]"

/**
 * Row actions hidden until the row (a `group`) is hovered or holds the focus. Only with a mouse:
 * on a touch screen they stay visible, since a hidden button would still take taps.
 */
export const revealOnHover =
  "hoverable:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 data-[popup-open]:opacity-100"

// --- Icons -----------------------------------------------------------------------

/** A Lucide icon, in the color of the text around it. Decorative: the control carries the label. */
export const Icon = <M>(h: H<M>, icon: IconNode, options: { readonly size?: number; readonly class?: string } = {}) => {
  const size = String(options.size ?? 16)
  return h.svg
    .attrs({
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      class: options.class,
    })
    .children(
      icon.map(([tag, attrs]) => {
        const shape = tag === "circle" ? h.circle : tag === "rect" ? h.rect : tag === "ellipse" ? h.ellipse : h.path
        return (shape as typeof h.path).attrs(attrs as never)
      }),
    )
}

// --- Buttons -----------------------------------------------------------------------

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "inverse"
export type ButtonSize = "sm" | "md" | "lg"

const buttonVariants: Record<ButtonVariant, string> = {
  primary: "bg-accent-solid text-cream hover:bg-accent-solid-hover font-semibold",
  secondary: "border border-line-control font-medium text-fg-2 hover:bg-hover hover:text-fg",
  ghost: "text-muted hover:bg-hover hover:text-fg",
  danger: "border border-negative/40 text-negative hover:bg-negative-soft",
  inverse: "bg-fg text-bg font-medium hover:opacity-90",
}

/** Button styles, also for links that look like buttons (a <button> inside an <a> is invalid). */
export const buttonClass = ({ variant = "secondary", size = "md" }: { variant?: ButtonVariant; size?: ButtonSize } = {}) =>
  cx(
    "relative inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-[8px] transition-colors duration-[120ms] disabled:pointer-events-none disabled:opacity-50",
    size !== "lg" && touchHitArea,
    size === "sm" && "h-7 px-2.5 text-[12px]",
    size === "md" && "h-8 px-3",
    size === "lg" && "h-11 px-4 text-[15px] max-md:h-[44px]",
    buttonVariants[variant],
  )

export const Spinner = <M>(h: H<M>, className?: string) =>
  h.span.attr("aria-hidden", "true").class("inline-block h-3.5 w-3.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent", className)

/**
 * A button: the caller chains `.on("click", …)` and its children. `loading` shows a spinner in
 * place of the icon and disables it.
 */
export const Button = <M>(
  h: H<M>,
  options: {
    readonly variant?: ButtonVariant
    readonly size?: ButtonSize
    readonly icon?: IconNode
    readonly loading?: boolean
    readonly disabled?: boolean
    readonly type?: "button" | "submit"
    readonly class?: string | false | null | undefined
  } = {},
) =>
  h.button
    .attr("type", options.type ?? "button")
    .disabled(Boolean(options.disabled || options.loading))
    .class(buttonClass(options), options.class)
    .children(options.loading ? Spinner(h) : options.icon ? Icon(h, options.icon, { size: options.size === "sm" ? 13 : 14 }) : null)

export const IconButton = <M>(
  h: H<M>,
  options: {
    readonly label: string
    readonly icon: IconNode
    readonly size?: "sm" | "md"
    readonly iconSize?: number
    readonly disabled?: boolean
    readonly class?: string | false | undefined
  },
) =>
  h.button
    .attrs({ type: "button", "aria-label": options.label, title: options.label })
    .disabled(options.disabled ?? false)
    .class(
      "inline-flex items-center justify-center rounded-[6px] text-muted transition-colors duration-[120ms] hover:bg-hover hover:text-fg disabled:opacity-40",
      touchHitArea,
      options.size === "sm" ? "h-6 w-6" : "h-8 w-8",
      options.class,
    )
    .children(Icon(h, options.icon, { size: options.iconSize ?? (options.size === "sm" ? 13 : 15) }))

export const Kbd = <M>(h: H<M>, className?: string) =>
  h.kbd.class("num rounded-[5px] border border-line-strong px-[5px] py-px text-[11px] font-normal leading-4 text-faint", className)

// --- Inputs ------------------------------------------------------------------------

export const inputClass =
  "h-8 w-full rounded-[8px] border border-line-control bg-transparent px-2.5 max-md:h-[44px] text-fg outline-none transition-colors placeholder:text-faint focus:border-accent focus-visible:outline-none"

/**
 * A `contextmenu` event goes only to the innermost element with a handler for it. This one does
 * nothing, so a text field inside a row with a context menu keeps the browser's own menu, for copy
 * and paste, instead of opening the row's menu, which would take the focus and close the field.
 */
export const keepNativeMenu = () => undefined

export const Input = <M>(h: H<M>, className?: string | false) => h.input.class(inputClass, className).on("contextmenu", keepNativeMenu)

export const Textarea = <M>(h: H<M>, className?: string) =>
  h.textarea
    .class(
      "w-full rounded-[8px] border border-line-control bg-transparent px-2.5 py-2 text-fg outline-none placeholder:text-faint focus:border-accent",
      className,
    )
    .on("contextmenu", keepNativeMenu)

/**
 * A labelled control. With several controls inside, pass `group`: a <label> would forward
 * every click on it to the first button.
 */
export const Field = <M, R = never>(
  h: H<M>,
  options: {
    readonly label: string
    readonly hint?: string | undefined
    readonly class?: string
    readonly group?: boolean
    readonly children: View.Input<M, R>
  },
) =>
  (options.group ? h.div.attrs({ role: "group", "aria-label": options.label }) : h.label)
    .class("flex flex-col gap-1.5", options.class)
    .children(
      h.span.class("text-[12px] text-muted").children(options.label),
      options.children,
      options.hint ? h.span.class("text-[12px] text-faint").children(options.hint) : null,
    )

export const SearchInput = <M>(h: H<M>, options: { readonly shortcut?: string; readonly class?: string; readonly wrapperClass?: string } = {}) => ({
  // oxlint-disable-next-line typescript/no-explicit-any -- the input's own type is kept by `I`.
  wrap: <I extends View.Content<M, any>>(input: I) =>
    h.div
      .class("relative", options.wrapperClass)
      .children(
        Icon(h, Search, { size: 14, class: "pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" }),
        input,
        options.shortcut ? Kbd(h, "pointer-events-none absolute right-2 top-1/2 -translate-y-1/2").children(options.shortcut) : null,
      ),
  input: Input(h, cx("pl-8", options.shortcut && "pr-8", options.class)),
})

/** A dashed area that takes a dropped file, or opens the file picker when clicked. */
export const DropZone = <M>(
  h: H<M>,
  options: {
    readonly onFile: (file: File) => M
    readonly onDragOver: (over: boolean) => M
    readonly over: boolean
    readonly busy: boolean
    readonly label: string
    readonly busyLabel: string
    readonly hint?: string
    readonly accept: string
    readonly inputTestId?: string
    /** Sets the height, among others. */
    readonly class: string
  },
) =>
  h.label
    .class(
      "flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[10px] border border-dashed transition-colors",
      options.over ? "border-accent bg-accent-soft" : "border-line-strong bg-subtle hover:bg-hover",
      options.class,
    )
    .on("dragover", () => (options.over ? undefined : options.onDragOver(true)))
    .on("dragleave", () => options.onDragOver(false))
    .on("drop", ({ files }) => (files[0] ? options.onFile(files[0]) : options.onDragOver(false)))
    .children(
      h.span
        .class("flex items-center gap-2 font-medium")
        .children(options.busy ? Spinner(h) : Icon(h, Upload, { size: 15, class: "text-muted" }), options.busy ? options.busyLabel : options.label),
      options.hint ? h.span.class("num text-[12px] text-faint").children(options.hint) : null,
      h.input
        .attrs({ type: "file", accept: options.accept, ...(options.inputTestId ? { "data-testid": options.inputTestId } : {}) })
        .class("hidden")
        .value("")
        .on("change", ({ files }) => (files[0] ? options.onFile(files[0]) : undefined)),
    )

// --- Toggles -----------------------------------------------------------------------

export const Switch = <M>(
  h: H<M>,
  options: { readonly checked: boolean; readonly onChange: (checked: boolean) => M; readonly label?: string; readonly disabled?: boolean },
) =>
  h.button
    .attrs({ type: "button", role: "switch", "aria-checked": options.checked ? "true" : "false", ...(options.label ? { "aria-label": options.label } : {}) })
    .attr("data-checked", options.checked ? "" : undefined)
    .disabled(options.disabled ?? false)
    .class(
      touchHitArea,
      "inline-flex h-[18px] w-[30px] shrink-0 items-center rounded-full bg-control-off transition-colors duration-[120ms] data-[checked]:bg-accent-solid disabled:opacity-50",
    )
    .on("click", options.onChange(!options.checked))
    .children(
      h.span.class(
        "block h-[14px] w-[14px] rounded-full bg-cream transition-transform duration-[120ms]",
        options.checked ? "translate-x-[14px]" : "translate-x-[2px]",
      ),
    )

export const Checkbox = <M>(
  h: H<M>,
  options: { readonly checked: boolean; readonly onChange: (checked: boolean) => M; readonly label?: string; readonly disabled?: boolean },
) =>
  h.button
    .attrs({ type: "button", role: "checkbox", "aria-checked": options.checked ? "true" : "false", ...(options.label ? { "aria-label": options.label } : {}) })
    .disabled(options.disabled ?? false)
    .class(
      touchHitArea,
      "flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border disabled:opacity-50",
      options.checked ? "border-accent-solid bg-accent-solid" : "border-control-off",
    )
    .on("click", options.onChange(!options.checked))
    .children(options.checked ? Icon(h, Check, { size: 11, class: "text-cream" }) : null)

/**
 * A row of tabs under the page header. Scrolls sideways when it runs out of room; a tab can carry
 * its own small action (remove…), shown on hover. Arrow keys move between tabs.
 */
export const Tabs = <M, T extends string, R = never>(
  h: H<M>,
  options: {
    readonly key?: string
    readonly value: T | null
    readonly onChange: (value: T) => M
    readonly items: ReadonlyArray<{
      readonly value: T
      readonly label: View.Input<M, R>
      readonly action?: { readonly label: string; readonly icon: IconNode; readonly msg: M }
    }>
    readonly label: string
    readonly class?: string
    /** After the last tab, e.g. a menu holding the less used ones. */
    readonly end?: View.Input<M, R>
  },
) =>
  KitTabs(h, {
    key: options.key ?? "tabs",
    props: { value: options.value, tabs: options.items.map((item) => ({ value: item.value })) },
    onEmit: { Selected: ({ value }) => options.onChange(value as T) },
    view: (tabs) =>
      tabs
        .list(
          h.div
            .attr("aria-label", options.label)
            .onMount(SelectedTabInView({}))
            .class("flex items-end gap-1 overflow-x-auto border-b border-line px-5", options.class),
        )
        .children(
          options.items.map((item) => {
            const active = item.value === options.value
            return h.div
              .key(item.value)
              .class(
                "group -mb-px flex shrink-0 items-center border-b-[3px] transition-colors duration-[120ms]",
                active ? "tab-on border-amber text-fg" : "border-transparent text-muted hover:text-fg",
              )
              .children(
                tabs
                  .tab({
                    element: h.button
                      .key(item.value)
                      .class(
                        "h-9 whitespace-nowrap px-2.5 outline-none focus-visible:text-fg max-md:h-[44px]",
                        active && "font-semibold",
                        item.action && "pr-1",
                      ),
                    value: item.value,
                  })
                  .children(item.label),
                item.action
                  ? h.button
                      .attrs({ type: "button", "aria-label": item.action.label, title: item.action.label })
                      .class("mr-1 rounded p-0.5 text-faint hover:text-fg", revealOnHover)
                      .on("click", item.action.msg)
                      .children(Icon(h, item.action.icon, { size: 12 }))
                  : null,
              )
          }),
          options.end ? h.div.class("flex h-9 shrink-0 items-center").children(options.end) : null,
        ),
  })

/** A choice among a few, shown side by side. Arrow keys move the choice. */
export const Segmented = <M, T extends string, R = never>(
  h: H<M>,
  options: {
    readonly key?: string
    readonly value: T
    readonly onChange: (value: T) => M
    readonly options: ReadonlyArray<{ readonly value: T; readonly label: View.Input<M, R> }>
    readonly class?: string
    readonly size?: "sm" | "md"
    readonly label?: string
  },
) =>
  RadioGroup(h, {
    key: options.key ?? "segmented",
    props: { value: options.value, items: options.options.map((o) => ({ value: o.value })) },
    onEmit: { Picked: ({ value }) => options.onChange(value as T) },
    view: (group) =>
      group
        .root(
          h.div
            .attrs(options.label ? { "aria-label": options.label } : {})
            .class("inline-grid rounded-[9px] border border-line bg-subtle p-[2px]", options.size === "sm" ? "text-[12px]" : "text-[13px]", options.class)
            .style({ gridTemplateColumns: `repeat(${options.options.length}, minmax(0, 1fr))` }),
        )
        .children(
          options.options.map((o) =>
            group
              .radio({
                element: h.button
                  .key(o.value)
                  .class(
                    "rounded-[6px] px-2.5 py-1 transition-colors duration-[120ms]",
                    touchHitArea,
                    options.value === o.value ? "bg-fg font-semibold text-bg" : "text-muted hover:text-fg",
                  ),
                value: o.value,
              })
              .children(o.label),
          ),
        ),
  })

// --- Amounts -----------------------------------------------------------------------

/** Monospaced amount that fades in when its value changes. */
export const Money = <M>(
  h: H<M>,
  value: number,
  options: {
    readonly class?: string | false | undefined
    readonly sign?: "auto" | "always"
    readonly decimals?: 0 | 2
    /** Color positives green (income) and leave negatives neutral. */
    readonly colored?: boolean
    /** Tells apart sibling amounts, which are keyed by their value so a change replays the fade. */
    readonly key?: string
  } = {},
) =>
  h.span
    .key(options.key === undefined ? String(value) : `${options.key}:${value}`)
    .class("num value-fade whitespace-nowrap", options.colored && value > 0 && "text-positive", options.class)
    .children(formatMoney(value, { sign: options.sign ?? "auto", decimals: options.decimals ?? 2 }))

/** Says "overspent" without its color: a stroke and a dot, readable at the size of the figures. */
export const OverspentMark = <M>(h: H<M>, height = 10) =>
  h.svg
    .attrs({
      width: String(height * 0.4),
      height: String(height),
      viewBox: "0 0 4 10",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "aria-hidden": "true",
    })
    .children(h.path.attrs({ d: "M2 1v4.5M2 9h.01" }))

export const AmountPill = <M>(h: H<M>, value: number, options: { readonly currency?: boolean; readonly class?: string } = {}) =>
  h.span
    .key(String(value))
    .class(
      "num value-fade inline-block whitespace-nowrap rounded-[5px] px-2 py-0.5 text-[12px]",
      value > 0 && "bg-positive-soft text-positive",
      value < 0 && "inline-flex items-center gap-1 bg-red font-medium text-cream",
      value === 0 && "text-muted shadow-[inset_0_0_0_1px_var(--border-control)]",
      options.class,
    )
    .children(value < 0 ? OverspentMark(h) : null, formatMoney(value, options.currency === undefined ? {} : { currency: options.currency }))

/** A headline amount, its cents smaller. */
export const BigMoney = <M>(h: H<M>, value: number, className?: string) => {
  const [euros, cents] = formatMoney(value).split(",")
  return h.span
    .key(String(value))
    .class("display value-fade whitespace-nowrap leading-none", className)
    .children(euros, h.span.class("text-[0.58em] tracking-normal").children(`,${cents}`))
}

/** The headline amount of a `hero` block, whose indigo leaves no room for red text: overdrawn, it sits on red. */
export const HeroMoney = <M>(h: H<M>, value: number, className?: string) =>
  value < 0
    ? h.span
        .class("inline-flex w-fit items-center gap-2 rounded-[10px] bg-red px-2.5 pb-1.5 pt-1")
        .children(OverspentMark(h, 22), BigMoney(h, value, className))
    : BigMoney(h, value, className)

/** The day an account goes below zero. */
export const OverdraftPill = <M>(h: H<M>, day: string, end?: View.Input<M>) =>
  h.span
    .class("inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-[6px] bg-red px-2 font-semibold text-cream")
    .children(OverspentMark(h), `À découvert dès le ${formatDayShort(day)}`, end)

/** The dots of what has not happened yet, in front of a line. */
export const NotYet = <M>(h: H<M>) => h.span.attr("aria-hidden", "true").class("halftone h-4 w-4 shrink-0 rounded-[3px] text-accent-fg")

export type ChipTone = "neutral" | "accent" | "warning" | "positive" | "negative"

export const chipClass = (tone: ChipTone = "neutral") =>
  cx(
    "inline-flex items-center gap-1 whitespace-nowrap rounded-[5px] px-2 py-0.5 text-[12px]",
    tone === "neutral" && "bg-active text-fg-3",
    tone === "accent" && "border border-accent-line bg-accent-soft text-accent-fg",
    tone === "warning" && "bg-warning-soft text-warning",
    tone === "positive" && "bg-positive-soft text-positive",
    tone === "negative" && "bg-negative-soft text-negative",
  )

export const Chip = <M>(h: H<M>, tone: ChipTone = "neutral", className?: string) => h.span.class(chipClass(tone), className)

const chipControlClass = "flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] border border-line-strong bg-subtle px-2.5 text-[13px] outline-none"

/** A chip that opens a menu or a picker; `label` names what the chip sets. Chain its children. */
export const ChipButton = <M>(h: H<M>, options: { readonly label?: string; readonly class?: string } = {}) => ({
  button: h.button.attr("type", "button").class(chipControlClass, touchHitArea, "hover:border-line-control focus-visible:border-accent", options.class),
  label: options.label ? h.span.class("text-faint").children(options.label) : null,
})

export const RemovableChip = <M, R = never>(h: H<M>, options: { readonly removeLabel: string; readonly onRemove: M; readonly children: View.Input<M, R> }) =>
  h.span.class(chipControlClass, "pr-1.5").children(
    options.children,
    h.button
      .attrs({ type: "button", "aria-label": options.removeLabel })
      .class("text-faint hover:text-fg", touchHitArea)
      .on("click", options.onRemove)
      .children(Icon(h, X, { size: 12 })),
  )

export const Dot = <M>(h: H<M>, color: string, className?: string) =>
  h.span.class("inline-block h-1.5 w-1.5 shrink-0 rounded-full", className).style({ background: color })

// --- States ------------------------------------------------------------------------

/** Gives each child of a table row the cell role, so a screen reader names the column of what it reads. */
export const asCells = <M, C extends ReadonlyArray<unknown>>(h: H<M>, role: "cell" | "columnheader", children: C): C =>
  children.map((child) =>
    child === null
      ? null
      : h.div
          .class("contents")
          .attr("role", role)
          .children(child as never),
  ) as never

export const EmptyState = <M, R = never>(
  h: H<M>,
  options: { readonly title: View.Input<M, R>; readonly action?: View.Input<M, R>; readonly class?: string; readonly children?: View.Input<M, R> },
) =>
  h.div
    .class("flex flex-col items-center justify-center gap-3 px-6 py-14 text-center", options.class)
    .children(h.p.class("max-w-[420px] text-fg-3").children(options.title), options.children, options.action)

/** In place of data that failed to load, so a failed query never looks like an endless load. */
export const ErrorState = <M>(h: H<M>, options: { readonly onRetry?: M; readonly class?: string } = {}) =>
  h.div
    .attr("role", "alert")
    .class("flex flex-col items-start gap-2", options.class)
    .onMount(KeepFocusOnPage({}))
    .children(
      h.p.class("text-muted").children("Impossible de charger ces données."),
      options.onRetry === undefined ? null : Button(h, { size: "sm" }).on("click", options.onRetry).children("Réessayer"),
    )

export const SkeletonRows = <M>(h: H<M>, options: { readonly rows?: number; readonly height?: number } = {}) =>
  h.div.attrs({ "aria-busy": "true", "aria-label": "Chargement" }).children(
    Array.from({ length: options.rows ?? 8 }, (_, i) =>
      h.div
        .key(String(i))
        .class("flex items-center gap-4 border-b border-line-subtle px-5")
        .style({ height: `${options.height ?? 36}px` })
        .children(h.span.class("skeleton h-3").style({ width: `${30 + ((i * 37) % 40)}%` }), h.span.class("skeleton ml-auto h-3 w-20")),
    ),
  )

export const SectionTitle = <M, R = never>(h: H<M>, title: View.Input<M, R>, action?: View.Input<M, R>) =>
  h.div.class("flex items-center justify-between px-5 pb-2 pt-5").children(h.h2.class("display text-[17px] max-md:text-[18px]").children(title), action)

/** A labelled figure; `id` labels its group for assistive technology. */
export const Kpi = <M, R = never>(
  h: H<M>,
  options: {
    readonly id: string
    readonly label: View.Input<M, R>
    readonly value: View.Input<M, R>
    readonly hint?: View.Input<M, R>
    readonly size?: "md" | "lg"
    readonly class?: string
    readonly valueClass?: string
  },
) =>
  h.div
    .attrs({ role: "group", "aria-labelledby": `kpi-${options.id}` })
    .class("flex min-w-0 flex-col gap-1", options.class)
    .children(
      h.span.attr("id", `kpi-${options.id}`).class("text-[12px] text-faint").children(options.label),
      h.span.class("display truncate leading-tight", options.size === "lg" ? "text-[26px]" : "text-[21px]", options.valueClass).children(options.value),
      options.hint ? h.span.class("text-[12px] text-muted").children(options.hint) : null,
    )

export const ProgressBar = <M>(h: H<M>, ratio: number, options: { readonly tone?: "accent" | "negative"; readonly class?: string } = {}) =>
  h.div
    .class("h-1 overflow-hidden rounded-full bg-bar", options.class)
    .children(
      h.div
        .class("h-full rounded-full transition-[width] duration-200", (options.tone ?? "accent") === "accent" ? "bg-accent" : "bg-negative")
        .style({ width: `${Math.max(0, Math.min(1, ratio)) * 100}%` }),
    )
