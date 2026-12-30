import { Context, Effect, Layer, Schema } from "effect"
import { type CapturedRow, MAX_CAPTURED_ROWS, toCapturedRows } from "#domain/capture"
import { isDay } from "#domain/dates"
import { type ExternalError, Invalid } from "../errors"
import { Ai, type AiFile } from "./ai"
import { MarketData } from "./market-data"

// What the model reads. Loose types on purpose: a date or currency it gets wrong is dropped
// below rather than failing the whole reading.
const Reading = Schema.Struct({
  document: Schema.Literals(["none", "payment", "operations"]),
  kind: Schema.Literals(["expense", "income"]),
  amount: Schema.NullOr(Schema.Number),
  currency: Schema.String,
  payee: Schema.NullOr(Schema.String),
  date: Schema.NullOr(Schema.String),
  notes: Schema.NullOr(Schema.String),
  operations: Schema.Array(
    Schema.Struct({
      day: Schema.NullOr(Schema.Number),
      month: Schema.NullOr(Schema.Number),
      year: Schema.NullOr(Schema.Number),
      amount: Schema.NullOr(Schema.Number),
      currency: Schema.String,
      payee: Schema.NullOr(Schema.String),
      label: Schema.String,
      pending: Schema.Boolean,
    }),
  ),
})
type Reading = typeof Reading.Type

export type ReceiptDraft = {
  kind: "expense" | "income"
  /** Positive cents in euros, already converted; null when unreadable or the rate is missing. */
  amount: number | null
  payee: string | null
  date: string | null
  notes: string | null
  /** Set when the document is in another currency; `rate` is null when no rate could be found. */
  foreign: { amount: number; currency: string; rate: number | null } | null
}

/** The lines of a bank app's list, in the order of the screen. */
export type CapturedList = { kind: "operations"; rows: CapturedRow[]; unreadable: number }

const SYSTEM = [
  "Tu lis une capture d'écran ou un PDF pour remplir un budget personnel.",
  "document : payment pour UN paiement ou encaissement (facture, ticket, panier, confirmation de commande ou de paiement, détail d'une seule opération) ; operations pour la liste des opérations d'un compte, dans l'appli, le site ou le relevé d'une banque, même si une seule ligne est visible ; none si aucun paiement ni encaissement n'est montré.",
  "Les articles d'un ticket, d'une facture ou d'un panier ne sont PAS des opérations : c'est un seul payment, dont le montant est le total.",
  "",
  "Si document = payment, remplis les champs suivants et laisse operations vide.",
  "kind : expense pour un achat ou une facture à payer, income pour un remboursement, un virement reçu ou un paiement encaissé.",
  "amount : le total réellement payé ou reçu, TTC, frais de port inclus, en nombre positif dans la devise du document (pas en centimes). null si illisible.",
  "currency : code ISO 4217 de ce montant (EUR, USD, GBP…), EUR si rien ne l'indique.",
  "payee : le commerçant ou l'émetteur, nom court et usuel (« Amazon », pas « Amazon EU S.à r.l. »). null si inconnu.",
  "date : date de la facture, de la commande ou du paiement, au format AAAA-MM-JJ. Une date sans année est dans l'année de `today`, ou la précédente si elle tomberait après `today`. null si absente.",
  "notes : en français, moins de 80 caractères, les articles achetés ou un résumé (« 2 livres, câble USB-C »). Jamais de numéro de facture, de commande ou de client. null si rien d'utile.",
  "",
  "Si document = operations, remplis operations, une entrée par ligne, dans l'ordre de l'écran, de haut en bas. Mets kind à expense, currency à EUR et les autres champs à null.",
  "N'y mets ni les soldes, ni les totaux, ni les en-têtes, ni les opérations trop coupées pour être lues.",
  "day, month, year : la date de la ligne, ou celle de l'en-tête au-dessus, qui vaut pour toutes les lignes jusqu'au suivant. « Aujourd'hui » et « Hier » se calculent depuis `today`. year = null si l'année n'est pas affichée. Les trois à null si l'en-tête de la ligne n'est pas visible : ne devine pas.",
  "amount : montant dans la devise affichée (pas en centimes), négatif pour un débit, positif pour un crédit. null si illisible.",
  "currency : code ISO 4217 de ce montant.",
  "payee : le commerçant ou la personne, nom court et usuel (« Carrefour »), sans la ville, le pays, la date ni les préfixes de la banque (« CB », « PRLV SEPA », « Virement de »). null si inconnu.",
  "label : le libellé de l'opération tel qu'il est affiché, sans le montant ni le sous-titre.",
  "pending : true si la ligne est marquée en attente, à venir, en cours ou en autorisation.",
].join("\n")

const MAX_TEXT = 200

const cleanText = (value: string | null) => {
  const trimmed = value?.trim() ?? ""
  return trimmed === "" ? null : trimmed.slice(0, MAX_TEXT)
}

const formatForeign = (cents: number, currency: string) => new Intl.NumberFormat("fr-FR", { style: "currency", currency }).format(cents / 100)

export class Receipts extends Context.Service<
  Receipts,
  {
    /**
     * Reads one operation from an image or a PDF, or the operations a capture of a bank app lists. Nothing
     * is written: the form shows them first. `lists` says that the caller can show several: a tab opened
     * before that existed does not ask for it.
     */
    read(args: { file: AiFile; today: string; lists?: boolean | undefined }): Effect.Effect<ReceiptDraft | CapturedList, ExternalError | Invalid>
  }
>()("runway/server/services/Receipts") {
  static readonly layer = Layer.effect(
    Receipts,
    Effect.gen(function* () {
      const ai = yield* Ai
      const market = yield* MarketData

      const toList = Effect.fn("Receipts.toList")(function* (reading: Reading, args: { file: AiFile; today: string; lists?: boolean | undefined }) {
        if (args.file.mediaType === "application/pdf") {
          return yield* new Invalid({ message: "Pour un relevé de compte, importe le fichier CSV ou OFX de ta banque depuis les réglages" })
        }
        if (!args.lists) return yield* new Invalid({ message: "Recharge la page pour lire une liste d'opérations" })
        const { rows, unreadable } = toCapturedRows(reading.operations, args.today)
        if (rows.length === 0) return yield* new Invalid({ message: "Aucune opération lisible sur cette capture" })
        if (rows.length > MAX_CAPTURED_ROWS) return yield* new Invalid({ message: `Plus de ${MAX_CAPTURED_ROWS} opérations : découpe la capture` })
        return { kind: "operations", rows, unreadable } satisfies CapturedList
      })

      const read = Effect.fn("Receipts.read")(function* (args: { file: AiFile; today: string; lists?: boolean | undefined }) {
        const reading = yield* ai.generate({
          schema: Reading,
          objectName: "receipt",
          system: SYSTEM,
          prompt: JSON.stringify({ today: args.today }),
          files: [args.file],
        })
        if (reading.document === "none") return yield* new Invalid({ message: "Aucun paiement trouvé dans ce document" })
        if (reading.document === "operations") return yield* toList(reading, args)

        const cents = reading.amount === null || !Number.isFinite(reading.amount) ? null : Math.round(Math.abs(reading.amount) * 100)
        const currency = /^[A-Za-z]{3}$/.test(reading.currency) ? reading.currency.toUpperCase() : "EUR"
        let amount = cents
        let foreign: ReceiptDraft["foreign"] = null
        let notes = cleanText(reading.notes)
        if (cents !== null && currency !== "EUR") {
          // The rate missing costs the amount only: the rest of the reading is still worth showing.
          const rate = yield* market.euroRate(currency).pipe(Effect.orElseSucceed(() => null))
          amount = rate === null ? null : Math.round(cents * rate)
          foreign = { amount: cents, currency, rate }
          const original =
            rate === null
              ? `${formatForeign(cents, currency)} (taux indisponible)`
              : `${formatForeign(cents, currency)} à ${rate.toLocaleString("fr-FR", { maximumFractionDigits: 4 })}`
          notes = notes ? `${notes} · ${original}` : original
        }

        return {
          kind: reading.kind,
          amount: amount === 0 ? null : amount,
          payee: cleanText(reading.payee),
          date: reading.date !== null && isDay(reading.date) ? reading.date : null,
          notes,
          foreign,
        } satisfies ReceiptDraft
      })

      return Receipts.of({ read })
    }),
  )
}
