import type { View } from "effect/ui"
import { Html } from "effect/ui/html"
import type { IconNode } from "./icons.ts"

type H<M> = Html.H<M>

export const cx = Html.classNames

/** Widens a small control's tap area on touch screens without moving the layout. Not for absolutely positioned elements. */
export const touchHitArea = "relative max-md:after:absolute max-md:after:-inset-3"

/** The headline amount at the top of a page. */
export const heroAmountClass = "num text-[30px] font-medium tracking-[-0.02em] max-md:text-[36px]"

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
  primary: "bg-accent-solid text-white hover:bg-accent-solid-hover font-medium",
  secondary: "border border-line-control text-fg-2 hover:bg-hover hover:text-fg",
  ghost: "text-muted hover:bg-hover hover:text-fg",
  danger: "border border-negative/40 text-negative hover:bg-negative-soft",
  inverse: "bg-fg text-bg font-medium hover:opacity-90",
}

/** Button styles, also for links that look like buttons (a <button> inside an <a> is invalid). */
export const buttonClass = ({ variant = "secondary", size = "md" }: { variant?: ButtonVariant; size?: ButtonSize } = {}) =>
  cx(
    "relative inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] transition-colors duration-[120ms] disabled:pointer-events-none disabled:opacity-50",
    // On touch screens the tap area grows to 40px without moving the layout.
    size === "sm" && "h-7 px-2.5 text-[12px] max-md:after:absolute max-md:after:-inset-1.5",
    size === "md" && "h-8 px-3 max-md:after:absolute max-md:after:-inset-1",
    size === "lg" && "h-11 px-4 text-[15px]",
    buttonVariants[variant],
  )

export const Spinner = <M>(h: H<M>, className?: string) =>
  h.span
    .attr("aria-hidden", "true")
    .class("inline-block h-3.5 w-3.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent", className)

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
  options: { readonly label: string; readonly icon: IconNode; readonly size?: "sm" | "md"; readonly iconSize?: number; readonly class?: string | false | undefined },
) =>
  h.button
    .attrs({ type: "button", "aria-label": options.label, title: options.label })
    .class(
      "relative inline-flex items-center justify-center rounded-[6px] text-muted transition-colors duration-[120ms] hover:bg-hover hover:text-fg disabled:opacity-40 max-md:after:absolute",
      options.size === "sm" ? "h-6 w-6 max-md:after:-inset-2" : "h-8 w-8 max-md:after:-inset-1",
      options.class,
    )
    .children(Icon(h, options.icon, { size: options.iconSize ?? (options.size === "sm" ? 13 : 15) }))

export const Kbd = <M>(h: H<M>, className?: string) =>
  h.kbd.class("num rounded-[4px] border border-line-control px-[5px] py-px text-[11px] font-normal leading-4 text-faint", className)

// --- Inputs ------------------------------------------------------------------------

export const inputClass =
  "h-8 w-full rounded-[8px] border border-line-control bg-transparent px-2.5 text-fg outline-none transition-colors placeholder:text-faint focus:border-accent-line focus-visible:outline-none"

export const Input = <M>(h: H<M>, className?: string | false) => h.input.class(inputClass, className)

export const Textarea = <M>(h: H<M>, className?: string) =>
  h.textarea.class(
    "w-full rounded-[8px] border border-line-control bg-transparent px-2.5 py-2 text-fg outline-none placeholder:text-faint focus:border-accent-line",
    className,
  )

/**
 * A labelled control. With several controls inside, pass `group`: a <label> would forward
 * every click on it to the first button.
 */
export const Field = <M, C extends View.Children<M>>(
  h: H<M>,
  options: { readonly label: string; readonly hint?: string | undefined; readonly class?: string; readonly group?: boolean; readonly children: C },
) =>
  (options.group ? h.div.attrs({ role: "group", "aria-label": options.label }) : h.label)
    .class("flex flex-col gap-1.5", options.class)
    .children(
      h.span.class("text-[12px] text-muted").children(options.label),
      options.children,
      options.hint ? h.span.class("text-[12px] text-faint").children(options.hint) : null,
    )
