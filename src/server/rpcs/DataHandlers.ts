import { DataRpcs } from "#domain/rpcs/DataRpcs"
import { runRpc } from "../runtime.ts"
import { Demo } from "../services/demo.ts"
import { ImportExport } from "../services/import-export.ts"

export const DataHandlers = DataRpcs.toLayer({
  SeedDemo: () => runRpc(Demo.use((s) => s.seed)),
  ImportStructure: ({ structure, include }) => runRpc(ImportExport.use((s) => s.importStructure(structure, include))),
  ImportExtras: ({ extras, maps }) => runRpc(ImportExport.use((s) => s.importExtras(extras, maps))),
  ImportTransactions: ({ rows, options }) => runRpc(ImportExport.use((s) => s.importTransactions(rows, options))),
  CountDuplicates: ({ probes }) => runRpc(ImportExport.use((s) => s.countDuplicates(probes))),
  WipeAllData: () => runRpc(ImportExport.use((s) => s.wipe)),
  ExportMeta: () => runRpc(ImportExport.use((s) => s.exportMeta)),
  ExportTransactions: ({ cursor, limit }) => runRpc(ImportExport.use((s) => s.exportTransactions(cursor, limit))),
})
