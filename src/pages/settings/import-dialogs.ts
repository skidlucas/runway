import { Schema } from "effect"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Confirm, Dialog, Overlay, Select } from "#components/overlays"
import { AccountSelect, cx, dataOf } from "#components/pickers"
import { toastThen } from "#components/toast"
import { Button, Checkbox, Field, Money, ProgressBar, Segmented, Switch } from "#components/ui"
import { CountBundleDuplicates, type ImportEvent, MapCsv, type ReadImport, RunBankImport, RunBundleImport } from "#data/data-commands"
import { GetAccounts } from "#data/queries"
import { compareIso, formatDayShort } from "#domain/dates"
import { dto } from "#domain/rpc"
import { count, plural } from "#domain/text"
import type { ImportBundle } from "#lib/import-bundle"
import type { ImportProgress } from "#lib/import-client"
import type { CsvMapping, ParsedBankFile } from "#lib/importers/bank"

type H<M> = Html.H<M>

const fmt = new Intl.NumberFormat("fr-FR")

const Closed = UiSchema.TaggedEnum({ Closed: {} })

const warning = <M>(h: H<M>) => h.div.class("mx-5 mb-3 rounded-[8px] border border-warning-line bg-warning-soft px-3 py-2.5 text-warning")

// --- Actual export or Runway backup ------------------------------------------------------

const importNotes = ({ skipped, approximated }: ImportBundle) =>
  [
    skipped.rules || skipped.schedules
      ? `Non repris : ${count(skipped.rules, "règle")} et ${count(skipped.schedules, "échéance")} qui utilisent des options que Runway ne gère pas.`
      : null,
    skipped.transactions ? `Non repris : ${count(skipped.transactions, "opération")} de comptes supprimés.` : null,
    skipped.budgets ? `Non repris : ${count(skipped.budgets, "montant")} du budget de suivi, Runway ne gère que le budget par enveloppes.` : null,
    approximated.schedules
      ? `${count(approximated.schedules, "échéance")} sur des jours précis ou avancées avant le week-end ${plural(approximated.schedules, "reprise")} au même jour chaque période : à vérifier après l'import.`
      : null,
  ].filter((note) => note !== null)

const statsCache = new WeakMap<ImportBundle, { topLevel: number; months: number; lastDate: string; payees: number }>()

/** What the dialog shows of a bundle, counted once: a backup can hold a hundred thousand operations. */
const statsOf = (bundle: ImportBundle) => {
  let stats = statsCache.get(bundle)
  if (!stats) {
    stats = {
      topLevel: bundle.transactions.filter((t) => !t.parentId).length,
      months: new Set(bundle.budgets.map((b) => b.month)).size,
      lastDate: bundle.transactions.reduce((m, t) => (compareIso(t.date, m) > 0 ? t.date : m), ""),
      payees: bundle.payees.filter((p) => !p.transferAccountId).length,
    }
    statsCache.set(bundle, stats)
  }
  return stats
}

const Included = Schema.Struct({
  transactions: Schema.Boolean,
  budgets: Schema.Boolean,
  rules: Schema.Boolean,
  schedules: Schema.Boolean,
  extras: Schema.Boolean,
})
type Included = typeof Included.Type
const Optional = Schema.Literals(["transactions", "budgets", "rules", "schedules", "extras"])
type Optional = typeof Optional.Type

const Mode = Schema.Literals(["merge", "replace"])

const BundleMessage = UiSchema.TaggedEnum({
  Toggled: { key: Optional, checked: Schema.Boolean },
  PickedMode: { mode: Mode },
  Counted: { duplicates: Schema.Number },
  CountFailed: {},
  Submitted: {},
  ConfirmedReplace: {},
  CancelledReplace: {},
  Progressed: { event: dto<ImportEvent>() },
  Failed: {},
  Announced: {},
  Cancelled: {},
  Ignored: {},
})

/** Shows what an Actual export or a Runway backup holds, lets the user leave parts out, then imports it. */
export const BundleImportDialog = Html.component({
  name: "BundleImportDialog",
  props: Schema.Struct({ fileName: Schema.String, bundle: dto<ImportBundle>() }),
  model: Schema.Struct({
    include: Included,
    mode: Mode,
    duplicates: Schema.NullOr(Schema.Number),
    duplicatesFailed: Schema.Boolean,
    progress: Schema.NullOr(dto<ImportProgress>()),
    confirming: Schema.Boolean,
    running: Schema.Boolean,
    /** The current data is gone: until the import completes, only part of the file is there. */
    wiped: Schema.Boolean,
  }),
  message: BundleMessage,
  events: Closed,
}).make({
  init: ($) => {
    const { bundle } = $.props
    return $.set({
      include: {
        transactions: true,
        budgets: true,
        rules: bundle.rules.length > 0,
        schedules: bundle.schedules.length > 0,
        extras: (bundle.extras?.assets.length ?? 0) + (bundle.extras?.savedViews.length ?? 0) > 0,
      },
      mode: "merge",
      duplicates: null,
      duplicatesFailed: false,
      progress: null,
      confirming: false,
      running: false,
      wiped: false,
    }).run(
      CountBundleDuplicates.make({ bundle }).pipe(
        Command.match({ onSuccess: (duplicates) => BundleMessage.Counted({ duplicates }), onFailure: () => BundleMessage.CountFailed() }),
      ),
    )
  },
  update: {
    Toggled: ($, { key, checked }) => $.evolve({ include: { ...$.model.include, [key]: checked } }),
    PickedMode: ($, { mode }) => $.evolve({ mode }),
    Counted: ($, { duplicates }) => $.evolve({ duplicates }),
    CountFailed: ($) => $.evolve({ duplicatesFailed: true }),
    Submitted: ($) =>
      $.model.mode === "replace" ? $.evolve({ confirming: true }) : $.evolve({ running: true, progress: null }).run(runImport($.props.bundle, $.model)),
    ConfirmedReplace: ($) => $.evolve({ confirming: false, running: true, progress: null }).run(runImport($.props.bundle, $.model)),
    CancelledReplace: ($) => $.evolve({ confirming: false }),
    Progressed: ($, { event }) =>
      event._tag === "Wiped"
        ? $.evolve({ wiped: true })
        : event._tag === "Progressed"
          ? $.evolve({ progress: event.progress })
          : $.run(toastThen(event.message, BundleMessage.Announced())),
    // Trying again in replace mode would wipe what is already imported and start over.
    Failed: ($) => $.evolve($.model.wiped ? { running: false, mode: "merge", duplicates: null } : { running: false }),
    Announced: ($) => $.emit(Closed.Closed()),
    Cancelled: ($) => ($.model.running ? $.model : $.emit(Closed.Closed())),
    Ignored: ($) => $.model,
  },
  view: (h, m) => {
    const { bundle, fileName } = h.props
    const stats = statsOf(bundle)
    const toImport = m.include.transactions ? Math.max(0, stats.topLevel - (m.mode === "merge" ? (m.duplicates ?? 0) : 0)) : 0
    const items: ReadonlyArray<{ key: Optional | null; label: string; count: string }> = [
      { key: null, label: "Comptes", count: fmt.format(bundle.accounts.length) },
      { key: null, label: "Catégories et groupes", count: fmt.format(bundle.categories.length) },
      { key: "transactions", label: "Opérations", count: fmt.format(stats.topLevel) },
      { key: "budgets", label: "Historique du budget", count: `${stats.months} mois` },
      { key: null, label: "Bénéficiaires", count: fmt.format(stats.payees) },
      { key: "rules", label: "Règles", count: fmt.format(bundle.rules.length) },
      { key: "schedules", label: "Échéances", count: fmt.format(bundle.schedules.length) },
      ...(bundle.extras
        ? [
            {
              key: "extras" as const,
              label: "Patrimoine et vues enregistrées",
              count: `${count(bundle.extras.assets.length, "bien")} · ${count(bundle.extras.savedViews.length, "vue")}`,
            },
          ]
        : []),
    ]
    const duplicates = m.duplicates ?? 0
    return h.div.class("contents").children(
      Dialog(h, {
        key: "bundle-import",
        open: true,
        onClose: BundleMessage.Cancelled(),
        title: `Importer « ${fileName} »`,
        description:
          bundle.source === "actual"
            ? `Fichier Actual détecté · budget « ${bundle.name} »${stats.lastDate ? ` · dernière opération le ${formatDayShort(stats.lastDate)}` : ""}`
            : "Sauvegarde Runway détectée",
        body: [
          h.div.class("py-2").children(
            items.map((item) => {
              const key = item.key
              return h.label
                .key(item.label)
                .class("flex items-center gap-3 px-5 py-[9px]")
                .children(
                  Checkbox(h, {
                    checked: key ? m.include[key] : true,
                    label: item.label,
                    disabled: key === null,
                    onChange: (checked) => (key ? BundleMessage.Toggled({ key, checked }) : BundleMessage.Ignored()),
                  }),
                  h.span.class(cx("flex-1", key === null && "text-fg-2")).children(item.label),
                  h.span.class("num text-[12px] text-muted").children(item.count),
                )
            }),
          ),
          m.wiped && !m.running
            ? warning(h).children("L'import s'est arrêté avant la fin. Relance-le pour ajouter ce qui manque : ce qui est déjà importé sera ignoré.")
            : null,
          m.mode === "merge" && duplicates
            ? warning(h).children(
                `${fmt.format(duplicates)} opération${duplicates > 1 ? "s existent" : " existe"} déjà (même date, montant et bénéficiaire). ${duplicates > 1 ? "Elles seront ignorées." : "Elle sera ignorée."}`,
              )
            : null,
          m.mode === "merge" && m.duplicatesFailed
            ? warning(h).children("Impossible de compter à l'avance les opérations déjà présentes. Elles seront quand même ignorées à l'import.")
            : null,
          ...importNotes(bundle).map((note) => h.p.key(note).class("mx-5 mb-3 text-[12px] text-faint").children(note)),
          h.div.class("mx-5 mb-4 flex items-center justify-between gap-3").children(
            h.span.class("text-muted").children("Mode"),
            Segmented(h, {
              key: "mode",
              size: "sm",
              value: m.mode,
              onChange: (mode) => BundleMessage.PickedMode({ mode }),
              options: [
                { value: "merge", label: "Fusionner" },
                { value: "replace", label: "Tout remplacer" },
              ],
            }),
          ),
          m.progress && m.progress.total > 0
            ? h.div
                .class("mx-5 mb-4 flex flex-col gap-1.5")
                .children(
                  ProgressBar(h, m.progress.done / m.progress.total),
                  h.span.class("num text-[12px] text-muted").children(`${fmt.format(m.progress.done)} / ${fmt.format(m.progress.total)}`),
                )
            : null,
        ],
        footer: [
          h.span.class("text-muted").children(m.mode === "merge" ? "Les données actuelles seront fusionnées" : "Les données actuelles seront effacées"),
          h.div.class("flex gap-2").children(
            Button(h, { disabled: m.running }).on("click", BundleMessage.Cancelled()).children("Annuler"),
            Button(h, { variant: m.mode === "replace" ? "danger" : "primary", loading: m.running })
              .attr("data-testid", "confirm-import")
              .on("click", BundleMessage.Submitted())
              .children(m.include.transactions ? `Importer ${count(toImport, "opération")}` : "Importer"),
          ),
        ],
      }),
      Confirm(h, {
        key: "replace",
        open: m.confirming,
        onClose: BundleMessage.CancelledReplace(),
        onConfirm: BundleMessage.ConfirmedReplace(),
        title: "Effacer toutes les données actuelles avant l'import ?",
        description: "Une sauvegarde complète est d'abord téléchargée, pour pouvoir revenir en arrière.",
        confirmLabel: "Tout effacer et importer",
      }),
    )
  },
})

const runImport = (bundle: ImportBundle, { include, mode }: { readonly include: Included; readonly mode: "merge" | "replace" }) =>
  RunBundleImport.make({ bundle, include, replace: mode === "replace" }).pipe(
    Command.match({ onSuccess: (event) => BundleMessage.Progressed({ event }), onFailure: () => BundleMessage.Failed() }),
  )

// --- Bank statement --------------------------------------------------------------------

type BankFile = Extract<ReadImport, { kind: "bank" }>

const BankMessage = UiSchema.TaggedEnum({
  Overlaid: { overlay: Overlay },
  PickedAccount: { accountId: Schema.String },
  Mapped: { mapping: dto<CsvMapping>() },
  Parsed: { parsed: dto<ParsedBankFile>() },
  ToggledRules: { applyRules: Schema.Boolean },
  Submitted: {},
  Progressed: { event: dto<ImportEvent>() },
  Failed: {},
  Announced: {},
  Cancelled: {},
})

const onOverlay = (overlay: Overlay) => BankMessage.Overlaid({ overlay })

const column = (value: string) => (value === "" ? null : Number(value))

/** Imports an OFX, QIF or CSV statement into one account; a CSV first gets its columns picked. */
export const BankImportDialog = Html.component({
  name: "BankImportDialog",
  props: Schema.Struct({ file: dto<BankFile>() }),
  model: Schema.Struct({
    overlay: Overlay,
    accountId: Schema.String,
    mapping: Schema.NullOr(dto<CsvMapping>()),
    parsed: dto<ParsedBankFile>(),
    applyRules: Schema.Boolean,
    progress: Schema.NullOr(dto<ImportProgress>()),
    running: Schema.Boolean,
  }),
  message: BankMessage,
  events: Closed,
  queries: { accounts: { query: GetAccounts, args: () => ({}) } },
}).make({
  init: ($) => ({
    overlay: null,
    accountId: "",
    mapping: $.props.file.guessed?.mapping ?? null,
    parsed: $.props.file.parsed,
    applyRules: true,
    progress: null,
    running: false,
  }),
  update: {
    Overlaid: ($, { overlay }) => $.evolve({ overlay }),
    PickedAccount: ($, { accountId }) => $.evolve({ accountId, overlay: null }),
    Mapped: ($, { mapping }) => {
      const rows = $.props.file.guessed?.rows
      return rows
        ? $.evolve({ mapping, overlay: null }).run(MapCsv.make({ rows, mapping }).pipe(Command.map((parsed) => BankMessage.Parsed({ parsed }))))
        : $.model
    },
    Parsed: ($, { parsed }) => $.evolve({ parsed }),
    ToggledRules: ($, { applyRules }) => $.evolve({ applyRules }),
    Submitted: ($) => {
      const accountId = $.model.accountId || firstOpenAccount(dataOf($.queries.accounts))
      if (!accountId || $.model.running || $.model.parsed.transactions.length === 0) return $.model
      return $.evolve({ running: true, progress: null }).run(
        RunBankImport.make({ parsed: $.model.parsed, accountId, applyRules: $.model.applyRules }).pipe(
          Command.match({ onSuccess: (event) => BankMessage.Progressed({ event }), onFailure: () => BankMessage.Failed() }),
        ),
      )
    },
    Progressed: ($, { event }) =>
      event._tag === "Finished"
        ? $.run(toastThen(event.message, BankMessage.Announced()))
        : event._tag === "Progressed"
          ? $.evolve({ progress: event.progress })
          : $.model,
    Failed: ($) => $.evolve({ running: false }),
    Announced: ($) => $.emit(Closed.Closed()),
    Cancelled: ($) => ($.model.running ? $.model : $.emit(Closed.Closed())),
  },
  view: (h, m) => {
    const { file } = h.props
    const accounts = dataOf(h.queries.accounts) ?? []
    const accountId = m.accountId || firstOpenAccount(accounts)
    const { parsed, mapping } = m
    const total = parsed.transactions.length
    const headers = file.guessed?.headers ?? []
    const columnOptions = headers.map((name, i) => ({ value: String(i), label: name || `Colonne ${i + 1}` }))
    const pick = (label: string, key: "date" | "payee" | "amount" | "debit" | "credit", placeholder?: string) =>
      mapping
        ? Field(h, {
            label,
            group: true,
            children: Select(h, {
              id: `column-${key}`,
              overlay: m.overlay,
              onOverlay,
              ariaLabel: label,
              value: mapping[key] === null ? "" : String(mapping[key]),
              onChange: (value) =>
                BankMessage.Mapped({ mapping: { ...mapping, [key]: key === "date" || key === "payee" ? Number(value || mapping[key]) : column(value) } }),
              options: columnOptions,
              ...(placeholder === undefined ? {} : { placeholder }),
            }),
          })
        : null
    return Dialog(h, {
      key: "bank-import",
      open: true,
      onClose: BankMessage.Cancelled(),
      title: `Importer « ${file.fileName} »`,
      description: `Fichier ${file.format.toUpperCase()} · ${count(total, "opération")} ${plural(total, "lue")}${parsed.errors ? ` · ${count(parsed.errors, "ligne")} ${plural(parsed.errors, "illisible")}` : ""}`,
      width: 640,
      body: h.div.class("flex flex-col gap-4 px-5 py-4").children(
        Field(h, {
          label: "Dans le compte",
          group: true,
          children: accounts.length
            ? AccountSelect(h, {
                id: "account",
                overlay: m.overlay,
                onOverlay,
                accounts,
                value: accountId,
                onChange: (id) => BankMessage.PickedAccount({ accountId: id }),
              })
            : h.span.class("text-warning").children("Crée d'abord un compte."),
        }),
        mapping
          ? h.div.class("grid grid-cols-3 gap-2 max-md:grid-cols-2").children(
              pick("Date", "date"),
              Field(h, {
                label: "Format de date",
                group: true,
                children: Select(h, {
                  id: "date-format",
                  overlay: m.overlay,
                  onOverlay,
                  ariaLabel: "Format de date",
                  value: mapping.dateFormat,
                  onChange: (dateFormat) => BankMessage.Mapped({ mapping: { ...mapping, dateFormat: dateFormat || mapping.dateFormat } }),
                  options: [
                    { value: "dmy", label: "jj/mm/aaaa" },
                    { value: "mdy", label: "mm/jj/aaaa" },
                    { value: "ymd", label: "aaaa-mm-jj" },
                  ],
                }),
              }),
              pick("Bénéficiaire / libellé", "payee"),
              pick("Montant", "amount", "(débit / crédit)"),
              pick("Débit", "debit", "—"),
              pick("Crédit", "credit", "—"),
              h.div.class("col-span-3 flex items-center gap-2 text-muted max-md:col-span-2").children(
                Checkbox(h, {
                  checked: mapping.hasHeader,
                  label: "Ligne d'en-tête",
                  onChange: (hasHeader) => BankMessage.Mapped({ mapping: { ...mapping, hasHeader } }),
                }),
                "La première ligne contient les noms des colonnes",
              ),
            )
          : null,
        h.div.class("overflow-hidden rounded-[8px] border border-line").children(
          parsed.transactions.slice(0, 6).map((t, i) =>
            h.div
              .key(String(i))
              .class(cx("grid grid-cols-[80px_minmax(0,1fr)_110px] gap-3 px-3 py-2", i > 0 && "border-t border-line-subtle"))
              .children(
                h.span.class("num text-[12px] text-muted").children(formatDayShort(t.date)),
                h.span.class("truncate").children(t.payee),
                Money(h, t.amount, { class: "text-right text-[12px]", colored: true, key: String(i) }),
              ),
          ),
          total === 0 ? h.p.class("px-3 py-3 text-muted").children("Aucune opération lisible avec ces colonnes.") : null,
        ),
        m.progress ? ProgressBar(h, m.progress.done / Math.max(1, m.progress.total)) : null,
      ),
      footer: [
        h.div
          .class("flex items-center gap-2 text-muted")
          .children(
            Switch(h, { checked: m.applyRules, label: "Appliquer les règles", onChange: (applyRules) => BankMessage.ToggledRules({ applyRules }) }),
            "Catégoriser avec les règles",
          ),
        h.div.class("flex gap-2").children(
          Button(h, { disabled: m.running }).on("click", BankMessage.Cancelled()).children("Annuler"),
          Button(h, { variant: "primary", loading: m.running, disabled: !accountId || total === 0 })
            .attr("data-testid", "confirm-import")
            .on("click", BankMessage.Submitted())
            .children(`Importer ${count(total, "opération")}`),
        ),
      ],
    })
  },
})

const firstOpenAccount = (accounts: ReadonlyArray<{ readonly id: string; readonly closed: boolean }> | undefined) => accounts?.find((a) => !a.closed)?.id ?? ""
