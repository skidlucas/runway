import { Effect, Exit, Queue, Schema, Stream } from "effect"
import { Command } from "effect/ui"
import { AppUi } from "#components/app-ui"
import { Toasts } from "#components/toast"
import { dto } from "#domain/rpc"
import { count, plural } from "#domain/text"
import { writes } from "#domain/written"
import type { ExportApi } from "#lib/export"
import type { ImportBundle } from "#lib/import-bundle"
import type { ImportApi, ImportInclude, ImportProgress } from "#lib/import-client"
import type { PendingImport } from "#lib/import-file"
import type { CsvMapping, CsvPreview, ParsedBankFile } from "#lib/importers/bank"
import { browserTimeZone, localToday } from "#lib/local-time"
import { Api } from "./Api.ts"

// The import and export code (sql.js, zip, CSV parsing) is loaded on first use, out of the main bundle.

/** A file read and waiting for its import. A bank file also carries the operations read, and a CSV its guessed columns. */
export type ReadImport =
  | Extract<PendingImport, { kind: "bundle" }>
  | (Extract<PendingImport, { kind: "bank" }> & { readonly parsed: ParsedBankFile; readonly guessed: CsvPreview | null })

/** What an import reports as it goes: the wipe before it if any, its progress, then the toast that sums it up. */
export type ImportEvent =
  | { readonly _tag: "Wiped" }
  | { readonly _tag: "Progressed"; readonly progress: ImportProgress }
  | { readonly _tag: "Finished"; readonly message: string }

export type BundleInclude = ImportInclude & { readonly extras: boolean }

const importedMessage = (inserted: number, duplicates: number, skipped: number, upcoming = 0) =>
  `${count(inserted, "opération")} ${plural(inserted, "importée")}${duplicates ? ` · ${count(duplicates, "doublon")} ${plural(duplicates, "ignoré")}` : ""}${skipped ? ` · ${count(skipped, "opération")} sans compte ${plural(skipped, "ignorée")}` : ""}${upcoming ? ` · ${count(upcoming, "opération")} à venir ${plural(upcoming, "ignorée")}` : ""}`

/** A server call that failed; `Api` has already told the user. */
class Reported {
  constructor(readonly error: unknown) {}
}

type Call = <A, E>(effect: Effect.Effect<A, E>) => Promise<A>

/**
 * Runs promise-based import or export code, handing it the server calls as promises. Any failure
 * other than a server call's (an unreadable file, a library that fails to load) is toasted here;
 * the Command then fails with no message of its own.
 */
const withCalls = <A>(toasts: Toasts["Service"], run: (call: Call, signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise((signal) =>
    run(
      (effect) =>
        Effect.runPromise(
          Effect.mapError(effect, (error) => new Reported(error)),
          { signal },
        ),
      signal,
    ),
  ).pipe(
    Effect.tapError(({ cause }) => (cause instanceof Reported ? Effect.void : toasts.failed(cause))),
    Effect.mapError(() => "failed"),
  )

const importApi = (api: Api["Service"], call: Call): ImportApi => ({
  importStructure: (input) => call(api.ImportStructure(input)),
  importTransactions: (input) => call(api.ImportTransactions(input)),
})

const exportApi = (api: Api["Service"], call: Call): ExportApi => ({
  exportMeta: () => call(api.ExportMeta({})),
  exportTransactions: (input) => call(api.ExportTransactions(input)),
})

const downloadBackup = async (api: Api["Service"], call: Call, filename: string) => {
  const { backupJson, fetchExport } = await import("#lib/export")
  const { downloadFile } = await import("#lib/download")
  downloadFile(backupJson(await fetchExport(exportApi(api, call))), filename, "application/json")
}

/** Reads a file dropped on the data page: an Actual export, a Runway backup or a bank statement. */
export class ReadImportFile extends Command.Service<ReadImportFile>()("data/ReadImportFile", {
  args: { file: dto<File>() },
  success: dto<ReadImport>(),
  error: Schema.String,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Toasts.useSync(
      (toasts) =>
        ({ file }) =>
          withCalls(toasts, async (): Promise<ReadImport> => {
            const { readImportFile } = await import("#lib/import-file")
            const pending = await readImportFile(file)
            if (pending.kind === "bundle") return pending
            if (pending.parsed) return { ...pending, parsed: pending.parsed, guessed: null }
            const { applyCsvMapping, guessCsvMapping } = await import("#lib/importers/bank")
            const guessed = guessCsvMapping(pending.rows ?? [])
            return { ...pending, parsed: applyCsvMapping(guessed.rows, guessed.mapping), guessed }
          }),
    ),
  )
}

/** The operations a CSV gives with the columns picked. */
export class MapCsv extends Command.Service<MapCsv>()("data/MapCsv", {
  args: { rows: dto<Array<Array<string>>>(), mapping: dto<CsvMapping>() },
  success: dto<ParsedBankFile>(),
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ rows, mapping }) =>
    Effect.promise(() => import("#lib/importers/bank")).pipe(Effect.map(({ applyCsvMapping }) => applyCsvMapping(rows, mapping))),
  )
}

/** How many of a bundle's operations already exist, for the import preview. A failure only shows in the dialog. */
export class CountBundleDuplicates extends Command.Service<CountBundleDuplicates>()("data/CountBundleDuplicates", {
  args: { bundle: dto<ImportBundle>() },
  success: Schema.Number,
  error: Schema.String,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Api.useSync(
      (api) =>
        ({ bundle }) =>
          Effect.tryPromise({
            try: async (signal) => {
              const { countBundleDuplicates } = await import("#lib/import-client")
              const total = await countBundleDuplicates(
                bundle,
                (probes) => Effect.runPromise(api.CountDuplicates({ probes }), { signal }),
                () => signal.aborted,
              )
              return total ?? 0
            },
            catch: () => "failed",
          }),
    ),
  )
}

/**
 * Turns an import that reports its progress through a callback into a stream of `ImportEvent`.
 * The import runs apart from the dialog that follows it: if the dialog goes away, on a change of
 * page, the import goes on, since stopping halfway would leave part of the file imported (or,
 * after a wipe, most of the data missing). It then toasts its result, or how to complete it if it
 * failed after a wipe, and reloads the pages' data itself.
 */
const importEvents = (
  toasts: Toasts["Service"],
  ui: AppUi["Service"],
  run: (call: Call, onProgress: (progress: ImportProgress) => void, onWiped: () => void) => Promise<string>,
) =>
  Stream.callback<ImportEvent, string>((queue) => {
    let wiped = false
    const onProgress = (progress: ImportProgress) => void Queue.offerUnsafe(queue, { _tag: "Progressed", progress })
    const onWiped = () => {
      wiped = true
      Queue.offerUnsafe(queue, { _tag: "Wiped" })
    }
    const done = Effect.runPromiseExit(withCalls(toasts, (call) => run(call, onProgress, onWiped)))
    const reportDetached = (exit: Exit.Exit<string, string>) => {
      const toast = Exit.isSuccess(exit)
        ? toasts.show(exit.value)
        : wiped
          ? toasts.show("L'import s'est arrêté avant la fin. Réimporte le même fichier en mode « Fusionner » pour le terminer.", {
              tone: "error",
              duration: 20_000,
            })
          : Effect.void
      Effect.runFork(toast.pipe(Effect.andThen(ui.request({ _tag: "ReloadData" }))))
    }
    return Effect.promise(() => done).pipe(
      Effect.map((exit) => {
        if (Exit.isFailure(exit)) return Queue.failCauseUnsafe(queue, exit.cause)
        Queue.offerUnsafe(queue, { _tag: "Finished", message: exit.value })
        Queue.endUnsafe(queue)
      }),
      Effect.onInterrupt(() => Effect.sync(() => void done.then(reportDetached))),
    )
  })

/**
 * Imports an Actual export or a Runway backup: its structure, its operations chunk by chunk, then
 * its extras. `replace` downloads a backup of the current data, then wipes everything first. The
 * backup's operations dated after today then become schedules.
 */
export class RunBundleImport extends Command.Service<RunBundleImport>()("data/RunBundleImport", {
  args: { bundle: dto<ImportBundle>(), include: dto<BundleInclude>(), replace: Schema.Boolean },
  success: dto<ImportEvent>(),
  error: Schema.String,
  stream: true,
  invalidates: () => writes("everything"),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* Api
      const toasts = yield* Toasts
      const ui = yield* AppUi
      return ({ bundle, include, replace }) =>
        importEvents(toasts, ui, async (call, onProgress, onWiped) => {
          const { runBundleImport } = await import("#lib/import-client")
          if (replace) {
            await downloadBackup(api, call, `runway-sauvegarde-avant-import-${localToday()}.json`)
            await call(api.WipeAllData({ confirm: "SUPPRIMER" }))
            onWiped()
          }
          const filtered: ImportBundle = {
            ...bundle,
            rules: include.rules ? bundle.rules : [],
            schedules: include.schedules ? bundle.schedules : [],
            budgets: include.budgets ? bundle.budgets : [],
            buffered: include.budgets ? bundle.buffered : [],
          }
          const result = await runBundleImport(filtered, include, importApi(api, call), onProgress)
          if (include.extras && bundle.extras) await call(api.ImportExtras({ extras: bundle.extras, maps: result.maps }))
          // `Api` keeps the daily sync's failures quiet; this one is the user's own action.
          await call(api.SyncSchedules({ timeZone: browserTimeZone() }).pipe(Effect.tapError(toasts.failed)))
          return importedMessage(result.inserted, result.duplicates, result.skipped)
        })
    }),
  )
}

/** Imports a bank statement into one account, leaving out the upcoming operations. */
export class RunBankImport extends Command.Service<RunBankImport>()("data/RunBankImport", {
  args: { parsed: dto<ParsedBankFile>(), accountId: Schema.String, applyRules: Schema.Boolean },
  success: dto<ImportEvent>(),
  error: Schema.String,
  stream: true,
  invalidates: () => writes("everything"),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* Api
      const toasts = yield* Toasts
      const ui = yield* AppUi
      return ({ parsed, accountId, applyRules }) =>
        importEvents(toasts, ui, async (call, onProgress) => {
          const { runBankImport } = await import("#lib/import-client")
          const result = await runBankImport(parsed, { accountId, applyRules, today: localToday() }, importApi(api, call).importTransactions, onProgress)
          return importedMessage(result.inserted, result.duplicates, result.skipped, result.upcoming)
        })
    }),
  )
}

export const ExportFormat = Schema.Literals(["actual", "csv", "json"])
export type ExportFormat = typeof ExportFormat.Type

export const LAST_EXPORT_KEY = "runway-last-export"

/** Downloads everything in one of the export formats and remembers the day; answers the toast to show, if any. */
export class ExportData extends Command.Service<ExportData>()("data/ExportData", {
  args: { format: ExportFormat },
  success: Schema.Struct({ day: Schema.String, message: Schema.NullOr(Schema.String) }),
  error: Schema.String,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* Api
      const toasts = yield* Toasts
      return ({ format }) =>
        withCalls(toasts, async (call) => {
          const today = localToday()
          const { actualExportZip, fetchExport } = await import("#lib/export")
          const { downloadFile } = await import("#lib/download")
          let message: string | null = null
          if (format === "actual") {
            const { zip, skippedRules } = await actualExportZip(exportApi(api, call))
            downloadFile(zip, `runway-actual-${today}.zip`, "application/zip")
            message = skippedRules ? `Export prêt · ${count(skippedRules, "règle")} sur montant non ${plural(skippedRules, "exportée")}` : "Export Actual prêt"
          } else if (format === "csv") {
            const { operationsCsv } = await import("#lib/csv-export")
            downloadFile(operationsCsv(await fetchExport(exportApi(api, call))), `runway-operations-${today}.csv`, "text/csv;charset=utf-8")
          } else {
            await downloadBackup(api, call, `runway-sauvegarde-${today}.json`)
          }
          try {
            localStorage.setItem(LAST_EXPORT_KEY, today)
          } catch {}
          return { day: today, message }
        })
    }),
  )
}

export const DataCommands = [
  ReadImportFile.layer,
  MapCsv.layer,
  CountBundleDuplicates.layer,
  RunBundleImport.layer,
  RunBankImport.layer,
  ExportData.layer,
] as const
