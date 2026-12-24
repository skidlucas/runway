import { Schema } from "effect"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AddAssetValuation, CreateAsset, type RemoteHit, type RemoteKind, UpdateAsset } from "#data/commands"
import type { In, WealthItem } from "#data/types"
import { formatMonthLong } from "#domain/dates"
import { formatMoney, parseAmount } from "#domain/money"
import { dto } from "#domain/rpc"
import {
  ASSET_TYPES,
  type AssetType,
  applyShare,
  FULL_SHARE,
  formatShare,
  isShare,
  loanBalance,
  loanEndMonth,
  loanMaxInstallments,
  loanMonthlyPayment,
  PROPERTY_TYPE_LABELS,
  PROPERTY_TYPES,
  type PropertyType,
  RETAINED_KINDS,
  RETAINED_LABELS,
  TYPE_LABELS,
} from "#domain/wealth"
import type { ValuationSource } from "#server/db/schema"
import { AppContext } from "./app-context.ts"
import { DataCredit } from "./data-credit.ts"
import { DateInput } from "./dates.ts"
import { Dialog, Overlay, Select } from "./overlays.ts"
import { RemotePicker } from "./remote-picker.ts"
import { toastThen } from "./toast.ts"
import { Button, Field, Input, Segmented, Textarea } from "./ui.ts"

type SourceKind = ValuationSource["kind"]
type AssetInput = In<"CreateAsset">

const AUTO_SOURCE: Partial<Record<AssetType, { kind: SourceKind; label: string }>> = {
  real_estate: { kind: "real_estate", label: "Prix DVF de la commune" },
  investment: { kind: "stock", label: "Cours en direct" },
  crypto: { kind: "crypto", label: "Cours en direct" },
}

const SUBTITLE_HINTS: Partial<Record<AssetType, string>> = {
  real_estate: "62 m² · Lyon 7e",
  vehicle: "48 000 km",
  watch: "Réf. 16610 · 2003",
  investment: "PEA Boursorama",
}

const centsText = (cents: number | null | undefined) => (cents == null ? "" : formatMoney(cents, { currency: false }))

const Picked = Schema.NullOr(Schema.Struct({ id: Schema.String, label: Schema.String }))

/** The fields typed as text, which the form keeps as typed until it is saved. */
const TextField = Schema.Literals([
  "name",
  "subtitle",
  "share",
  "purchase",
  "purchaseDate",
  "declared",
  "declaredDate",
  "quantity",
  "surface",
  "principal",
  "rate",
  "years",
  "firstPaymentDate",
  "insurance",
  "estimate",
  "notes",
])
type TextField = typeof TextField.Type

const Draft = Schema.Struct({
  name: Schema.String,
  type: Schema.Literals(ASSET_TYPES),
  subtitle: Schema.String,
  share: Schema.String,
  purchase: Schema.String,
  purchaseDate: Schema.String,
  declared: Schema.String,
  declaredDate: Schema.String,
  retained: Schema.Literals(RETAINED_KINDS),
  sourceKind: Schema.Literals(["manual", "real_estate", "crypto", "stock", "loan"]),
  coin: Picked,
  symbol: Picked,
  commune: Picked,
  quantity: Schema.String,
  surface: Schema.String,
  propertyType: Schema.Literals(PROPERTY_TYPES),
  principal: Schema.String,
  rate: Schema.String,
  years: Schema.String,
  firstPaymentDate: Schema.String,
  insurance: Schema.String,
  /** A manual estimate, recorded as a valuation dated today. */
  estimate: Schema.String,
  notes: Schema.String,
})
type Draft = typeof Draft.Type

const draftOf = (item: WealthItem | null): Draft => {
  const s = item?.source ?? { kind: "manual" as const }
  return {
    name: item?.name ?? "",
    type: item?.type ?? "real_estate",
    subtitle: item?.subtitle ?? "",
    share: String((item?.share ?? FULL_SHARE) / 100).replace(".", ","),
    purchase: centsText(item?.purchase?.amount),
    purchaseDate: item?.purchase?.date ?? "",
    declared: centsText(item?.declared?.amount),
    declaredDate: item?.declared?.date ?? "",
    retained: item?.retained ?? "estimated",
    sourceKind: item ? s.kind : "real_estate",
    coin: s.kind === "crypto" ? { id: s.coinId, label: s.label ?? s.coinId } : null,
    symbol: s.kind === "stock" ? { id: s.symbol, label: s.label ?? s.symbol } : null,
    commune: s.kind === "real_estate" ? { id: s.inseeCode, label: s.label ?? `Commune ${s.inseeCode}` } : null,
    quantity: s.kind === "crypto" || s.kind === "stock" ? String(s.quantity).replace(".", ",") : "",
    surface: s.kind === "real_estate" ? String(s.surface).replace(".", ",") : "",
    propertyType: s.kind === "real_estate" ? s.propertyType : "apartment",
    principal: s.kind === "loan" ? centsText(s.principal) : "",
    rate: s.kind === "loan" ? String(s.annualRatePct).replace(".", ",") : "",
    years: s.kind === "loan" ? String(s.months / 12).replace(".", ",") : "",
    firstPaymentDate: s.kind === "loan" ? s.firstPaymentDate : "",
    insurance: s.kind === "loan" ? centsText(s.insurance) : "",
    estimate: "",
    notes: item?.notes ?? "",
  }
}

const parseNumber = (raw: string) => {
  const n = Number(raw.replace(/\s/g, "").replace(",", "."))
  return raw.trim() === "" || !Number.isFinite(n) ? null : n
}

const optionalAmount = (raw: string) => (raw.trim() === "" ? null : parseAmount(raw))

/**
 * Turns the form into the service input, or explains what is missing. A loan's changed installments
 * are not in the form (its schedule edits them): they come from the asset as it is.
 */
const toInput = (d: Draft, item: WealthItem | null): { error: string } | { input: AssetInput; estimate: number | null } => {
  const purchase = optionalAmount(d.purchase)
  const declared = optionalAmount(d.declared)
  const estimate = d.sourceKind === "manual" ? optionalAmount(d.estimate) : null
  const percent = parseNumber(d.share)
  const share = percent === null ? null : Math.round(percent * 100)
  if (share === null || !isShare(share)) return { error: "La part détenue doit être comprise entre 0 et 100 %." }
  let source: ValuationSource
  switch (d.type === "loan" ? "loan" : d.sourceKind) {
    case "loan": {
      const principal = parseAmount(d.principal)
      const rate = parseNumber(d.rate)
      const years = parseNumber(d.years)
      if (principal === null || rate === null || years === null || !d.firstPaymentDate) {
        return { error: "Renseigne le capital, le taux, la durée et la date de 1re échéance." }
      }
      const insurance = optionalAmount(d.insurance)
      if (insurance === null && d.insurance.trim() !== "") return { error: "L'assurance doit être un montant." }
      const months = Math.round(years * 12)
      const current = item?.source?.kind === "loan" ? item.source : null
      // A shorter loan drops the changed installments that its schedule can no longer reach.
      const reachable = (o: { installment: number }) => o.installment <= loanMaxInstallments({ months })
      const overrides = (current?.overrides ?? []).filter(reachable)
      const steps = (current?.steps ?? []).filter(reachable)
      source = {
        kind: "loan",
        principal,
        annualRatePct: rate,
        months,
        firstPaymentDate: d.firstPaymentDate,
        ...(overrides.length > 0 ? { overrides } : {}),
        ...(steps.length > 0 ? { steps } : {}),
        ...(insurance !== null ? { insurance } : {}),
      }
      break
    }
    case "crypto": {
      const quantity = parseNumber(d.quantity)
      if (!d.coin || quantity === null) return { error: "Choisis la crypto et la quantité détenue." }
      source = { kind: "crypto", coinId: d.coin.id, quantity, label: d.coin.label }
      break
    }
    case "stock": {
      const quantity = parseNumber(d.quantity)
      if (!d.symbol || quantity === null) return { error: "Choisis le titre et le nombre de parts." }
      source = { kind: "stock", symbol: d.symbol.id, quantity, label: d.symbol.label }
      break
    }
    case "real_estate": {
      const surface = parseNumber(d.surface)
      if (!d.commune || surface === null) return { error: "Choisis la commune et indique la surface." }
      source = { kind: "real_estate", inseeCode: d.commune.id, surface, propertyType: d.propertyType, label: d.commune.label }
      break
    }
    default:
      source = { kind: "manual" }
  }
  if ((d.purchase.trim() && purchase === null) || (d.declared.trim() && declared === null) || (d.estimate.trim() && estimate === null)) {
    return { error: "Un des montants est invalide." }
  }
  return {
    estimate,
    input: {
      name: d.name,
      type: d.type,
      subtitle: d.subtitle || null,
      purchase: d.type === "loan" || purchase === null ? null : { amount: purchase, date: d.purchaseDate || null },
      declared: d.type === "loan" || declared === null ? null : { amount: declared, date: d.declaredDate || null },
      retained: d.type === "loan" ? "estimated" : d.retained,
      share,
      source,
      notes: d.notes || null,
    },
  }
}

const Message = UiSchema.TaggedEnum({
  Typed: { field: TextField, value: Schema.String },
  PickedType: { type: Schema.Literals(ASSET_TYPES) },
  PickedEstimation: { auto: Schema.Boolean },
  PickedRetained: { retained: Schema.Literals(RETAINED_KINDS) },
  PickedPropertyType: { propertyType: Schema.Literals(PROPERTY_TYPES) },
  PickedRemote: { kind: Schema.Literals(["commune", "coin", "symbol"]), id: Schema.String, label: Schema.String },
  ChangedOverlay: { overlay: Overlay },
  Submitted: {},
  Stored: { id: Schema.String },
  Done: { id: Schema.String },
  Failed: {},
  Announced: { id: Schema.String },
  Cancelled: {},
})
type Message = typeof Message.Type
type H = Html.H<Message>

/** The server already toasts a failure: the form only has to become usable again. */
const settle =
  <A>(onSuccess: (value: A) => Message) =>
  <E, R>(command: Command.Unmatched<A, E, R, "Effect">) =>
    command.pipe(Command.match({ onSuccess, onFailure: () => Message.Failed() }))

const PICKED_FIELD = { commune: "commune", coin: "coin", symbol: "symbol" } as const

/** Adds an asset or a loan, or edits `item`. `Saved` carries the asset's id. */
export const AssetDialog = Html.component({
  name: "AssetDialog",
  props: Schema.Struct({ item: Schema.NullOr(dto<WealthItem>()) }),
  model: Schema.Struct({
    draft: Draft,
    overlay: Overlay,
    saving: Schema.Boolean,
    /** Set once the asset exists: if its estimate then fails, saving again updates it instead of adding a second one. */
    created: Schema.NullOr(Schema.String),
  }),
  message: Message,
  events: UiSchema.TaggedEnum({ Saved: { id: Schema.String }, Closed: {} }),
  reads: { app: AppContext },
}).make({
  init: ($) => ({ draft: draftOf($.props.item), overlay: null, saving: false, created: null }),
  update: {
    Typed: ($, { field, value }) => $.evolve({ draft: { ...$.model.draft, [field]: value } }),
    PickedType: ($, { type }) => $.evolve({ draft: { ...$.model.draft, type, sourceKind: type === "loan" ? "loan" : (AUTO_SOURCE[type]?.kind ?? "manual") } }),
    PickedEstimation: ($, { auto }) => {
      const kind = AUTO_SOURCE[$.model.draft.type]?.kind
      return $.evolve({ draft: { ...$.model.draft, sourceKind: auto && kind ? kind : "manual" } })
    },
    PickedRetained: ($, { retained }) => $.evolve({ draft: { ...$.model.draft, retained } }),
    PickedPropertyType: ($, { propertyType }) => $.evolve({ draft: { ...$.model.draft, propertyType } }),
    PickedRemote: ($, { kind, id, label }) => $.evolve({ draft: { ...$.model.draft, [PICKED_FIELD[kind]]: { id, label } } }),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    Submitted: ($) => {
      const { item } = $.props
      const parsed = toInput($.model.draft, item)
      if ($.model.saving || $.model.draft.name.trim() === "" || "error" in parsed) return $.model
      const existing = item?.id ?? $.model.created
      return $.evolve({ saving: true }).run(
        existing
          ? UpdateAsset.make({ id: existing, input: parsed.input }).pipe(settle(() => Message.Stored({ id: existing })))
          : CreateAsset.make(parsed.input).pipe(settle((id: string) => Message.Stored({ id }))),
      )
    },
    Stored: ($, { id }) => {
      const parsed = toInput($.model.draft, $.props.item)
      const stored = $.evolve({ created: $.props.item ? null : id })
      if ("input" in parsed && parsed.estimate !== null)
        return stored.run(AddAssetValuation.make({ assetId: id, date: $.reads.app.today, amount: parsed.estimate }).pipe(settle(() => Message.Done({ id }))))
      return stored.evolve({ saving: false }).run(toastThen($.props.item ? "Bien mis à jour" : "Bien ajouté", Message.Announced({ id })))
    },
    Done: ($, { id }) => $.evolve({ saving: false }).run(toastThen($.props.item ? "Bien mis à jour" : "Bien ajouté", Message.Announced({ id }))),
    Announced: ($, { id }) => $.emit({ _tag: "Saved", id }).emit({ _tag: "Closed" }),
    Failed: ($) => $.evolve({ saving: false }),
    Cancelled: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h, m) => {
    const { item } = h.props
    const d = m.draft
    const auto = AUTO_SOURCE[d.type]
    const parsed = toInput(d, item)
    const text = (field: TextField, className?: string) =>
      Input(h, className)
        .value(d[field])
        .on("input", ({ value }) => Message.Typed({ field, value }))
    const amount = (field: TextField, placeholder: string) => text(field, "num").attrs({ inputmode: "decimal", placeholder })
    const date = (field: "purchaseDate" | "declaredDate" | "firstPaymentDate", optional: boolean) =>
      DateInput(h, {
        key: field,
        props: { value: d[field], ...(optional ? { optional: true } : {}) },
        onEmit: { Changed: ({ day }) => Message.Typed({ field, value: day }), Entered: () => undefined },
      })
    return Dialog(h, {
      open: true,
      onClose: Message.Cancelled(),
      title: item ? `Modifier « ${item.name} »` : "Ajouter un bien",
      width: 520,
      body: h.div.class("flex flex-col gap-3 px-5 py-4").children(
        h.div.class("grid grid-cols-[1fr_170px] gap-3 max-md:grid-cols-1").children(
          Field(h, { label: "Nom", children: text("name").attrs({ autofocus: "", placeholder: "Appartement Lyon 7e" }) }),
          Field(h, {
            label: "Type",
            group: true,
            children: Select(h, {
              id: "type",
              overlay: m.overlay,
              onOverlay: (overlay) => Message.ChangedOverlay({ overlay }),
              value: d.type,
              onChange: (type) => (type ? Message.PickedType({ type }) : Message.ChangedOverlay({ overlay: null })),
              options: ASSET_TYPES.map((t) => ({ value: t, label: TYPE_LABELS[t] })),
              ariaLabel: "Type",
            }),
          }),
        ),
        h.div
          .class("grid grid-cols-[1fr_120px] gap-3")
          .children(
            Field(h, { label: "Détail (facultatif)", children: text("subtitle").attr("placeholder", SUBTITLE_HINTS[d.type] ?? "") }),
            Field(h, { label: "Part détenue (%)", children: amount("share", "100") }),
          ),
        "input" in parsed && parsed.input.share !== FULL_SHARE
          ? h.p
              .class("-mt-1 text-[12px] text-faint")
              .children(
                `Saisis les montants du ${d.type === "loan" ? "contrat" : "bien"} en entier : runway ne compte que ta part (${formatShare(parsed.input.share)}).`,
              )
          : null,
        d.type === "loan"
          ? h.div
              .class("contents")
              .children(
                h.div
                  .class("grid grid-cols-2 gap-3")
                  .children(
                    Field(h, { label: "Capital emprunté", children: amount("principal", "200 000") }),
                    Field(h, { label: "Taux annuel (%)", children: amount("rate", "3,1") }),
                    Field(h, { label: "Durée (années)", children: amount("years", "20") }),
                    Field(h, { label: "Date de 1re échéance", children: date("firstPaymentDate", false) }),
                    Field(h, { label: "Assurance mensuelle", children: amount("insurance", "—") }),
                  ),
                loanPreview(h, parsed, h.reads.app.today),
              )
          : h.div.class("contents").children(
              h.div
                .class("grid grid-cols-[1fr_150px] gap-x-3 gap-y-3")
                .children(
                  Field(h, { label: "Prix d'achat", children: amount("purchase", "—") }),
                  Field(h, { label: "Date d'achat", children: date("purchaseDate", true) }),
                  Field(h, { label: "Valeur déclarée", children: amount("declared", "—") }),
                  Field(h, { label: "Déclarée le", children: date("declaredDate", true) }),
                ),
              h.div.class("flex flex-col gap-2 rounded-[10px] border border-line p-3").children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.span.class("text-[12px] text-muted").children("Estimation"),
                  auto
                    ? Segmented(h, {
                        key: "estimation",
                        size: "sm",
                        label: "Estimation",
                        value: d.sourceKind === "manual" ? "manual" : "auto",
                        onChange: (v) => Message.PickedEstimation({ auto: v === "auto" }),
                        options: [
                          { value: "auto", label: auto.label },
                          { value: "manual", label: "À la main" },
                        ],
                      })
                    : null,
                ),
                sourceFields(h, d),
              ),
              h.div.class("flex flex-col gap-1.5").children(
                h.span.class("text-[12px] text-muted").children("Valeur retenue dans le total"),
                Segmented(h, {
                  key: "retained",
                  label: "Valeur retenue dans le total",
                  value: d.retained,
                  onChange: (retained) => Message.PickedRetained({ retained }),
                  options: RETAINED_KINDS.map((kind) => ({ value: kind, label: RETAINED_LABELS[kind] })),
                }),
              ),
            ),
        Field(h, {
          label: "Infos (facultatif)",
          children: Textarea(h)
            .attrs({ rows: "2", placeholder: "Boîte et papiers, assurée…" })
            .value(d.notes)
            .on("input", ({ value }) => Message.Typed({ field: "notes", value })),
        }),
      ),
      footer: [
        h.span
          .attr("aria-live", "polite")
          .class("text-[12px] text-negative")
          .children("error" in parsed && d.name.trim() ? parsed.error : ""),
        h.div.class("flex gap-2").children(
          Button(h).on("click", Message.Cancelled()).children("Annuler"),
          Button(h, { variant: "primary", disabled: d.name.trim() === "" || "error" in parsed, loading: m.saving })
            .on("click", Message.Submitted())
            .children(item ? "Enregistrer" : "Ajouter"),
        ),
      ],
    })
  },
})

const loanPreview = (h: H, parsed: ReturnType<typeof toInput>, today: string) => {
  if ("error" in parsed || parsed.input.source.kind !== "loan") return null
  const terms = parsed.input.source
  const share = parsed.input.share
  const owned = (amount: number) => formatMoney(applyShare(amount, share))
  const payment = share === FULL_SHARE ? "Mensualité" : `Ta part (${formatShare(share)}) : mensualité`
  const insurance = terms.insurance ? ` + assurance ${owned(terms.insurance)}` : ""
  return h.p
    .class("text-[12px] text-muted")
    .children(
      `${payment} ${owned(Math.round(loanMonthlyPayment(terms)))}${insurance} · capital restant ${owned(loanBalance(terms, today))} · fin ${formatMonthLong(loanEndMonth(terms)).toLowerCase()}`,
    )
}

const remotePicker = (h: H, kind: RemoteKind, value: { readonly label: string } | null, placeholder: string, searchPlaceholder: string) =>
  RemotePicker(h, {
    key: kind,
    props: { kind, value: value?.label ?? null, placeholder, searchPlaceholder },
    onEmit: ({ hit }: { hit: RemoteHit }) => Message.PickedRemote({ kind, id: hit.id, label: hit.label }),
  })

const sourceFields = (h: H, d: Draft) => {
  const amount = (field: "quantity" | "surface" | "estimate", placeholder: string, label: string) =>
    Input(h, "num")
      .attrs({ inputmode: "decimal", placeholder, "aria-label": label })
      .value(d[field])
      .on("input", ({ value }) => Message.Typed({ field, value }))
  switch (d.sourceKind) {
    case "real_estate":
      return h.div.class("grid grid-cols-[1fr_90px] gap-2").children(
        remotePicker(h, "commune", d.commune, "Commune", "Nom ou code postal"),
        amount("surface", "m²", "Surface en m²"),
        Segmented(h, {
          key: "property-type",
          size: "sm",
          class: "col-span-2 justify-self-start",
          label: "Type de bien",
          value: d.propertyType,
          onChange: (propertyType: PropertyType) => Message.PickedPropertyType({ propertyType }),
          options: PROPERTY_TYPES.map((type) => ({ value: type, label: PROPERTY_TYPE_LABELS[type] })),
        }),
        h.p
          .class("col-span-2 text-[12px] text-faint")
          .children(
            "Prix médian au m² des ventes des 12 derniers mois publiés (DVF), multiplié par la surface. Mis à jour chaque mois. ",
            DataCredit(h, "dvf", "text-[12px]"),
          ),
      )
    case "crypto":
      return h.div
        .class("grid grid-cols-[1fr_120px] gap-2")
        .children(
          remotePicker(h, "coin", d.coin, "Crypto-monnaie", "Bitcoin, ETH…"),
          amount("quantity", "Quantité", "Quantité"),
          h.p.class("col-span-2 text-[12px] text-faint").children("Cours en euros, mis à jour chaque jour · ", DataCredit(h, "coingecko", "text-[12px]")),
        )
    case "stock":
      return h.div
        .class("grid grid-cols-[1fr_120px] gap-2")
        .children(
          remotePicker(h, "symbol", d.symbol, "Titre, ETF ou fonds", "Nom, ISIN ou symbole"),
          amount("quantity", "Parts", "Nombre de parts"),
          h.p.class("col-span-2 text-[12px] text-faint").children("Dernier cours connu, converti en euros. Mis à jour chaque jour."),
        )
    default:
      return h.div
        .class("flex flex-col gap-2")
        .children(
          amount("estimate", "Estimation actuelle (facultatif)", "Estimation actuelle"),
          h.p
            .class("text-[12px] text-faint")
            .children(
              "Pas de cote automatique fiable pour ce type de bien. Ajoute une estimation de temps en temps depuis le détail du bien : runway signale celles de plus de 6 mois.",
            ),
        )
  }
}
