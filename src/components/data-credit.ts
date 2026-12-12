import type { Html } from "effect/ui/html"
import type { ValuationSource } from "#server/db/schema"

const CREDITS = {
  coingecko: { prefix: "", label: "Powered by CoinGecko", href: "https://www.coingecko.com/" },
  dvf: { prefix: "Source : ", label: "Statistiques DVF, data.gouv.fr (ODbL)", href: "https://www.data.gouv.fr/fr/datasets/statistiques-dvf/" },
} as const

export type CreditedSource = keyof typeof CREDITS

/** The provider whose terms ask to be credited wherever its figures appear, if any. */
export const creditOf = (source: ValuationSource | null | undefined): CreditedSource | null =>
  source?.kind === "crypto" ? "coingecko" : source?.kind === "real_estate" ? "dvf" : null

export const DataCredit = <M>(h: Html.H<M>, source: CreditedSource, className?: string) => {
  const credit = CREDITS[source]
  return h.span
    .class("text-[11px] text-faint", className)
    .children(
      credit.prefix,
      h.a
        .attrs({ href: credit.href, target: "_blank", rel: "noopener noreferrer" })
        .class("underline-offset-2 hover:text-fg hover:underline")
        .children(credit.label),
    )
}
