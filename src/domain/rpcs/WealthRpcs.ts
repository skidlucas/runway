import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import type { MarketData } from "#server/services/market-data"
import type { Wealth } from "#server/services/wealth"
import { AssetType, Day, Id, Ids, Name, Notes, RetainedValue, SearchText, ValuationSource } from "../inputs.ts"
import { AppFailure, OpaqueDefect, returns } from "../rpc.ts"

const DatedAmount = Schema.NullOr(Schema.Struct({ amount: Schema.Int, date: Schema.NullOr(Day) }))

export const AssetInput = Schema.Struct({
  name: Name,
  type: AssetType,
  subtitle: Schema.NullOr(Name),
  purchase: DatedAmount,
  declared: DatedAmount,
  retained: RetainedValue,
  share: Schema.Int,
  source: ValuationSource,
  notes: Schema.NullOr(Notes),
})

const Query = { query: SearchText }

export const WealthRpcs = RpcGroup.make(
  Rpc.make("GetWealth", { payload: {}, success: returns<typeof Wealth, "overview">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("GetWealthAssets", { payload: {}, success: returns<typeof Wealth, "assetsOverview">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("GetCoinHistory", { payload: { coinId: Id }, success: returns<typeof Wealth, "coinHistory">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("CreateAsset", { payload: AssetInput, success: returns<typeof Wealth, "create">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("UpdateAsset", { payload: { id: Id, input: AssetInput }, success: returns<typeof Wealth, "update">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("DeleteAsset", { payload: { id: Id }, success: returns<typeof Wealth, "remove">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("AddAssetValuation", {
    payload: { assetId: Id, date: Day, amount: Schema.Int },
    success: returns<typeof Wealth, "addValuation">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("SetLoanPayments", {
    payload: {
      id: Id,
      changes: Schema.Array(
        Schema.Struct({
          installment: Schema.Int,
          payment: Schema.NullOr(Schema.Union([Schema.Int, Schema.Literal("interest_only")])),
          onward: Schema.optional(Schema.Boolean),
        }),
      ),
    },
    success: returns<typeof Wealth, "setLoanPayments">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("RefreshValuations", {
    payload: { ids: Schema.optional(Ids) },
    success: returns<typeof Wealth, "refresh">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("SearchCoins", { payload: Query, success: returns<typeof MarketData, "searchCoins">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("SearchSymbols", { payload: Query, success: returns<typeof MarketData, "searchSymbols">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("SearchCommunes", { payload: Query, success: returns<typeof MarketData, "searchCommunes">(), error: AppFailure, defect: OpaqueDefect }),
)
