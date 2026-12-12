import { WealthRpcs } from "#domain/rpcs/WealthRpcs"
import { runRpc } from "../runtime.ts"
import { MarketData } from "../services/market-data.ts"
import { Wealth } from "../services/wealth.ts"

export const WealthHandlers = WealthRpcs.toLayer({
  GetWealth: () => runRpc(Wealth.use((w) => w.overview)),
  GetWealthAssets: () => runRpc(Wealth.use((w) => w.assetsOverview)),
  GetCoinHistory: ({ coinId }) => runRpc(Wealth.use((w) => w.coinHistory(coinId))),
  CreateAsset: (input) => runRpc(Wealth.use((w) => w.create(input))),
  UpdateAsset: ({ id, input }) => runRpc(Wealth.use((w) => w.update(id, input))),
  DeleteAsset: ({ id }) => runRpc(Wealth.use((w) => w.remove(id))),
  AddAssetValuation: (input) => runRpc(Wealth.use((w) => w.addValuation(input))),
  SetLoanPayments: ({ id, changes }) => runRpc(Wealth.use((w) => w.setLoanPayments(id, changes))),
  RefreshValuations: ({ ids }) => runRpc(Wealth.use((w) => w.refresh(ids ? { ids } : {}))),
  SearchCoins: ({ query }) => runRpc(MarketData.use((m) => m.searchCoins(query))),
  SearchSymbols: ({ query }) => runRpc(MarketData.use((m) => m.searchSymbols(query))),
  SearchCommunes: ({ query }) => runRpc(MarketData.use((m) => m.searchCommunes(query))),
})
