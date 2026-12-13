import type { Html } from "effect/ui/html"
import { cx } from "./ui.ts"

/** Logotype "runway" followed by the indigo dash sitting on the baseline. */
export const Logo = <M>(h: Html.H<M>, options: { readonly size?: 16 | 48; readonly class?: string } = {}) => {
  const size = options.size ?? 16
  const big = size === 48
  return h.span
    .class(cx("inline-flex items-baseline font-semibold tracking-[-0.04em] text-fg", options.class))
    .style({ fontSize: `${size}px`, gap: "3px" })
    .children(
      "runway",
      h.span.attr("aria-hidden", "true").style({
        width: `${big ? 22 : 7}px`,
        height: `${big ? 7 : 3}px`,
        borderRadius: `${big ? 2 : 1}px`,
        background: "var(--logo-dash)",
        display: "inline-block",
      }),
    )
}
