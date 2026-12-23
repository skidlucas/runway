import type { Html } from "effect/ui/html"
import { cx } from "./ui.ts"

/** The app icon. Decorative: the wordmark or the link around it carries the name. */
export const LogoMark = <M>(h: Html.H<M>, size: number) => h.img.attrs({ src: "/favicon.svg", alt: "", width: String(size), height: String(size) })

/** The app icon followed by the wordmark. */
export const Logo = <M>(h: Html.H<M>, options: { readonly size?: "sm" | "lg"; readonly class?: string } = {}) => {
  const big = options.size === "lg"
  return h.span
    .class(cx("display inline-flex items-center leading-none text-fg", big ? "gap-4 text-[44px]" : "gap-2.5 text-[21px]", options.class))
    .children(LogoMark(h, big ? 68 : 32), "runway")
}
