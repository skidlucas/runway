import { Effect, Schema, Stream } from "effect"
import { Command, Subscription, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AlertTriangle } from "#components/icons"
import { Dialog } from "#components/overlays"
import { cx } from "#components/pickers"
import { PageHeader } from "#components/shell"
import { toast } from "#components/toast"
import { Button, DropZone, Field, Input } from "#components/ui"
import { act, SeedDemo, WipeAllData } from "#data/commands"
import { ExportData, ExportFormat, LAST_EXPORT_KEY, type ReadImport, ReadImportFile } from "#data/data-commands"
import { formatDayShort } from "#domain/dates"
import { dto } from "#domain/rpc"
import { count } from "#domain/text"
import { BankImportDialog, BundleImportDialog } from "./import-dialogs.ts"

const Message = UiSchema.TaggedEnum({
  DraggedOver: { over: Schema.Boolean },
  Dropped: { file: dto<File>() },
  Read: { pending: dto<ReadImport>() },
  ReadFailed: {},
  ClosedImport: {},
  ReadLastExport: { day: Schema.NullOr(Schema.String) },
  ClickedExport: { format: ExportFormat },
  Exported: { day: Schema.String, message: Schema.NullOr(Schema.String) },
  ExportFailed: {},
  ClickedDemo: {},
  Seeded: { transactions: Schema.Number },
  OpenedWipe: {},
  ClosedWipe: {},
  TypedWipe: { text: Schema.String },
  ConfirmedWipe: {},
  Wiped: {},
})
type Message = typeof Message.Type
type H = Html.H<Message>

const readLastExport = () => {
  try {
    return localStorage.getItem(LAST_EXPORT_KEY)
  } catch {
    return null
  }
}

const EXPORTS: ReadonlyArray<{ readonly format: ExportFormat; readonly title: string; readonly hint: string }> = [
  { format: "actual", title: "Format Actual", hint: "Réimportable dans Actual Budget" },
  { format: "csv", title: "CSV", hint: "Opérations uniquement, une ligne par opération" },
  { format: "json", title: "JSON complet", hint: "Comptes, budget, patrimoine, règles : sauvegarde restaurable" },
]

const section = (h: H, title: string, hint: string) =>
  h.div.class("flex flex-col gap-1").children(h.h2.class("text-[15px] font-medium").children(title), h.p.class("text-muted").children(hint))

/** Imports a file, exports everything, loads the demo or wipes everything. */
export const DataSettings = Html.component({
  name: "DataSettings",
  model: Schema.Struct({
    pending: Schema.NullOr(dto<ReadImport>()),
    over: Schema.Boolean,
    lastExport: Schema.NullOr(Schema.String),
    exporting: Schema.NullOr(ExportFormat),
    wipe: Schema.NullOr(Schema.String),
  }),
  message: Message,
}).make({
  init: () => ({ pending: null, over: false, lastExport: null, exporting: null, wipe: null }),
  update: {
    DraggedOver: ($, { over }) => $.evolve({ over }),
    Dropped: ($, { file }) =>
      $.evolve({ over: false }).run(
        ReadImportFile.make({ file }).pipe(Command.match({ onSuccess: (pending) => Message.Read({ pending }), onFailure: () => Message.ReadFailed() })),
      ),
    Read: ($, { pending }) => $.evolve({ pending }),
    ReadFailed: ($) => $.model,
    ClosedImport: ($) => $.evolve({ pending: null }),
    ReadLastExport: ($, { day }) => $.evolve({ lastExport: day }),
    ClickedExport: ($, { format }) =>
      $.model.exporting
        ? $.model
        : $.evolve({ exporting: format }).run(
            ExportData.make({ format }).pipe(Command.match({ onSuccess: (done) => Message.Exported(done), onFailure: () => Message.ExportFailed() })),
          ),
    Exported: ($, { day, message }) => {
      const next = $.evolve({ exporting: null, lastExport: day })
      return message ? next.run(toast(message)) : next
    },
    ExportFailed: ($) => $.evolve({ exporting: null }),
    ClickedDemo: ($) => $.run(SeedDemo.make({}).pipe(act(({ transactions }) => Message.Seeded({ transactions })))),
    Seeded: ($, { transactions }) => $.run(toast(`Démo chargée : ${count(transactions, "opération")}`)),
    OpenedWipe: ($) => $.evolve({ wipe: "" }),
    ClosedWipe: ($) => $.evolve({ wipe: null }),
    TypedWipe: ($, { text }) => $.evolve({ wipe: text }),
    ConfirmedWipe: ($) => ($.model.wipe === "SUPPRIMER" ? $.run(WipeAllData.make({ confirm: "SUPPRIMER" }).pipe(act(() => Message.Wiped()))) : $.model),
    Wiped: ($) => $.evolve({ wipe: null }).run(toast("Toutes les données ont été effacées")),
  },
  subscriptions: () => [Subscription.make("last-export", Stream.fromEffect(Effect.sync(() => Message.ReadLastExport({ day: readLastExport() }))))],
  view: (h, m) => {
    const pending = m.pending
    return h.div.class("contents").children(
      PageHeader(h, { title: "Réglages", crumb: "Données", fromMore: true }),
      h.div.class("flex max-w-[760px] flex-col gap-7 px-8 py-7 max-md:px-5").children(
        h.section.class("flex flex-col gap-3").children(
          section(h, "Importer", "Depuis Actual, une sauvegarde Runway, ou un fichier bancaire (OFX, QIF, CSV)."),
          DropZone(h, {
            onFile: (file) => Message.Dropped({ file }),
            onDragOver: (over) => Message.DraggedOver({ over }),
            over: m.over,
            busy: h.isRunning(ReadImportFile),
            label: "Déposer un fichier ici",
            busyLabel: "Lecture du fichier…",
            hint: ".zip (Actual) · .json · .ofx · .qif · .csv",
            accept: ".zip,.json,.csv,.txt,.ofx,.qfx,.qif",
            inputTestId: "import-file",
            class: "h-[120px]",
          }),
        ),
        exportSection(h, m.lastExport, m.exporting),
        dangerZone(h, h.isRunning(SeedDemo)),
      ),
      pending?.kind === "bundle"
        ? BundleImportDialog(h, {
            key: `bundle:${pending.fileName}`,
            props: { fileName: pending.fileName, bundle: pending.bundle },
            onEmit: () => Message.ClosedImport(),
          })
        : null,
      pending?.kind === "bank"
        ? BankImportDialog(h, { key: `bank:${pending.fileName}`, props: { file: pending }, onEmit: () => Message.ClosedImport() })
        : null,
      m.wipe === null
        ? null
        : Dialog(h, {
            key: "wipe",
            open: true,
            onClose: Message.ClosedWipe(),
            title: "Effacer toutes les données",
            description: "Comptes, opérations, budget, règles, échéances et patrimoine seront supprimés. Pense à exporter avant.",
            width: 420,
            body: h.form
              .class("px-5 py-4")
              .on("submit", Message.ConfirmedWipe())
              .children(
                Field(h, {
                  label: "Tape SUPPRIMER pour confirmer",
                  children: Input(h)
                    .attr("autofocus", "")
                    .value(m.wipe)
                    .on("input", ({ value }) => Message.TypedWipe({ text: value })),
                }),
              ),
            footer: [
              h.span,
              h.div.class("flex gap-2").children(
                Button(h).on("click", Message.ClosedWipe()).children("Annuler"),
                Button(h, { variant: "danger", disabled: m.wipe !== "SUPPRIMER", loading: h.isRunning(WipeAllData) })
                  .on("click", Message.ConfirmedWipe())
                  .children("Effacer"),
              ),
            ],
          }),
    )
  },
})

const exportSection = (h: H, last: string | null, exporting: ExportFormat | null) =>
  h.section.class("flex flex-col gap-3").children(
    section(h, "Exporter", last ? `Dernier export : ${formatDayShort(last)} ${last.slice(0, 4)}` : "Aucun export depuis cet appareil"),
    h.div.class("rounded-[10px] border border-line").children(
      EXPORTS.map(({ format, title, hint }, i) =>
        h.div
          .key(format)
          .attrs({ role: "group", "aria-label": title })
          .class(cx("flex items-center gap-3 px-4 py-3.5", i > 0 && "border-t border-line"))
          .children(
            h.span.class("flex flex-1 flex-col gap-0.5").children(h.span.class("font-medium").children(title), h.span.class("text-muted").children(hint)),
            Button(h, { variant: format === "actual" ? "inverse" : "secondary", loading: exporting === format, disabled: exporting !== null })
              .on("click", Message.ClickedExport({ format }))
              .children(format === "actual" ? "Exporter .zip" : "Exporter"),
          ),
      ),
    ),
  )

const dangerZone = (h: H, seeding: boolean) =>
  h.section
    .class("flex flex-col gap-3")
    .children(
      section(h, "Zone sensible", "Pour repartir de zéro, ou tester avec des données de démonstration."),
      h.div
        .class("flex flex-wrap gap-2")
        .children(
          Button(h, { loading: seeding }).on("click", Message.ClickedDemo()).children("Charger des données de démonstration"),
          Button(h, { variant: "danger", icon: AlertTriangle }).on("click", Message.OpenedWipe()).children("Effacer toutes les données"),
        ),
    )
