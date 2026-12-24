import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import type { Demo } from "#server/services/demo"
import type { ImportExport } from "#server/services/import-export"
import { Day, DuplicateProbe, ImportExtrasInput, ImportStructureInput, ImportTransactionsInput } from "../inputs.ts"
import { AppFailure, OpaqueDefect, returns } from "../rpc.ts"

export const DataRpcs = RpcGroup.make(
  Rpc.make("SeedDemo", { payload: {}, success: returns<typeof Demo, "seed">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("ImportStructure", {
    payload: ImportStructureInput,
    success: returns<typeof ImportExport, "importStructure">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("ImportExtras", { payload: ImportExtrasInput, success: returns<typeof ImportExport, "importExtras">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("ImportTransactions", {
    payload: ImportTransactionsInput,
    success: returns<typeof ImportExport, "importTransactions">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("CountDuplicates", {
    payload: { probes: Schema.Array(DuplicateProbe) },
    success: returns<typeof ImportExport, "countDuplicates">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("WipeAllData", {
    payload: { confirm: Schema.Literal("SUPPRIMER") },
    success: returns<typeof ImportExport, "wipe">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("ExportMeta", { payload: {}, success: returns<typeof ImportExport, "exportMeta">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("ExportTransactions", {
    payload: {
      cursor: Schema.NullOr(Schema.Struct({ date: Day, createdAt: Schema.String, id: Schema.String })),
      limit: Schema.Int,
    },
    success: returns<typeof ImportExport, "exportTransactions">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
)
