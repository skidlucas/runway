import { eq } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Result } from "effect"
import { addDays, addMonths, type Day, diffDays, firstDay, isDay, lastDay, type Month, monthOf, monthRange } from "#domain/dates"
import {
  type AllocationSlice,
  allocation,
  applyShare,
  type AssetType,
  type AssetValues,
  BUCKET_OF_TYPE,
  type DatedAmount,
  FULL_SHARE,
  isShare,
  latestOn,
  type PropertyType,
  applyLoanChanges,
  loanBalanceAt,
  loanChangesProblem,
  type LoanPaymentChange,
  type LoanRow,
  loanSchedule,
  loanStartDate,
  type RetainedKind,
  historyChange,
  isAutomaticSource,
  retainedValueAt,
  type WealthBucket,
  type WealthChange,
} from "#domain/wealth"
import { bulkInsertStatements, Db, type DbError, newId } from "../db/client"
import { readSource, readSparkline } from "../db/json-columns"
import { assets, assetValuations, type ValuationSource } from "../db/schema"
import { type ExternalError, Invalid, NotFound } from "../errors"
import { type CoinMarket, MarketData, type PricePoint } from "./market-data"
import { Settings } from "./settings"

type EstimateDto = {
  /**
   * `valuation`: the asset's latest recorded value, dated. `loan`: today's remaining capital from the
   * amortization schedule. `account`: a tracked account's balance today.
   */
  kind: "valuation" | "loan" | "account"
  amount: number
  date: Day
  /** Where the number comes from, shown under it ("Estimation DVF", "Cours en direct"…). */
  label: string
  automatic: boolean
  unitPrice: number | null
  /** Last month of data behind the estimate, when the source lags (DVF). */
  asOf: Month | null
}

/** A coin's trend at its last refresh; `sparkline` is its last 7 days, one price every 4 hours. */
export type CoinTrend = { date: Day; change24h: number | null; change7d: number | null; sparkline: number[] }

/** What the detail of a crypto charts, read from D1 only. */
export type CoinHistory = {
  /** Daily euro prices over the last year, oldest first. */
  daily: PricePoint[]
  /** Hourly euro prices over the 7 days before `at` (ISO), oldest first; null until a refresh saved them. */
  hourly: { at: string; prices: ReadonlyArray<number> } | null
}

export type WealthItem = {
  id: string
  kind: "asset" | "account"
  name: string
  type: AssetType
  bucket: WealthBucket
  subtitle: string | null
  isLiability: boolean
  purchase: DatedAmount | null
  declared: DatedAmount | null
  estimate: EstimateDto | null
  retained: RetainedKind
  /** The value actually used, after falling back when the retained one is missing. */
  retainedUsed: RetainedKind | null
  /**
   * Part owned, in basis points. `purchase`, `declared` and `estimate` are for the whole asset;
   * `value` and `history` are already reduced to this part.
   */
  share: number
  /** Signed contribution to the net worth (liabilities are negative). */
  value: number
  /** Retained value at each month end of `WealthOverview.months` (signed). */
  history: number[]
  /** A manual estimate older than six months, worth refreshing by hand. */
  stale: boolean
  source: ValuationSource | null
  notes: string | null
  /** Crypto only, once a refresh has priced the coin. */
  trend: CoinTrend | null
}

export type WealthOverview = {
  today: Day
  months: Month[]
  netWorth: number
  /**
   * Change over the history window, measured from its first non-zero month: with less than a
   * year of data, "since March" is honest where "over 12 months" would compare against nothing.
   */
  change: WealthChange | null
  allocation: AllocationSlice[]
  history: number[]
  items: WealthItem[]
  /** Closed accounts, left out of `items` but still counted in the months they held money. */
  closed: Array<{ type: AssetType; history: number[] }>
  /** Accounts followed but left out of the net worth, its history and its allocation. */
  excluded: WealthItem[]
  /** Some automatic estimates are out of date: the page refreshes them in the background. */
  needsRefresh: boolean
}

export type AssetInput = {
  name: string
  type: AssetType
  subtitle: string | null
  purchase: DatedAmount | null
  declared: DatedAmount | null
  retained: RetainedKind
  share: number
  source: ValuationSource
  notes: string | null
}

export type RefreshResult = { updated: number; failures: Array<{ assetId: string; name: string; message: string }> }

type AssetRow = typeof assets.$inferSelect
type AccountRow = { id: string; name: string; kind: string; offBudget: number; closed: number; inNetWorth: number; balance: number; opening: number }
type MonthlyTotal = { accountId: string; month: Month; total: number }
type ValuationRow = {
  assetId: string
  date: Day
  amount: number
  source: string
  automatic: number
  unitPrice: number | null
  asOf: Month | null
}

const HISTORY_MONTHS = 12
// CoinGecko only serves histories coin by coin, and answers 429 beyond 30 calls a minute with a
// Demo key: they are fetched one at a time, up to this many per refresh, the rest next refresh.
export const COIN_HISTORIES_PER_REFRESH = 10
const YEAR_DAYS = 365
const STALE_MANUAL_DAYS = 183
const DVF_REFRESH_DAYS = 30

const SOURCE_LABELS: Record<string, string> = {
  dvf: "Estimation DVF",
  coingecko: "Cours en direct",
  yahoo: "Cours en direct",
  manual: "Saisie manuelle",
}

const refreshDue = (source: ValuationSource, lastAutomatic: Day | null, today: Day) =>
  isAutomaticSource(source) &&
  (lastAutomatic === null || (source.kind === "real_estate" ? diffDays(lastAutomatic, today) >= DVF_REFRESH_DAYS : lastAutomatic < today))

/** An asset's last automatic value before this month. */
type PastValue = { assetId: string; date: Day; amount: number; unitPrice: number | null }

/** Past month-ends of an asset still to be priced, with the last value known before them. */
type MissingMonthEnds = { asset: AssetRow; known: PastValue | undefined; days: Day[] }

/**
 * The past 12 month-ends while no automatic value predates this month, then those since the last
 * one that does: nothing is priced on the days nobody opens the app. As this month's values do not
 * count, a history that failed or was postponed is retried until the month ends.
 */
const missingMonthEnds = (asset: AssetRow, known: PastValue | undefined, today: Day): Day[] => {
  // DVF publishes its prices months late: nothing newer than the last estimate for a missed month.
  if (known && asset.source.kind === "real_estate") return []
  const current = monthOf(today)
  return monthRange(addMonths(current, -HISTORY_MONTHS), addMonths(current, -1))
    .map(lastDay)
    .filter((day) => (!known || day > known.date) && (asset.purchaseDate === null || day >= asset.purchaseDate))
}

const groupBy = <T>(rows: ReadonlyArray<T>, key: (row: T) => string) => {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const group = groups.get(key(row))
    if (group) group.push(row)
    else groups.set(key(row), [row])
  }
  return groups
}

const estimateOf = (source: ValuationSource, latest: ValuationRow | undefined, today: Day, schedule: ReadonlyArray<LoanRow>): EstimateDto | null => {
  if (source.kind === "loan") {
    return {
      kind: "loan",
      amount: loanBalanceAt(source, schedule, today),
      date: today,
      label: "Tableau d'amortissement",
      automatic: true,
      unitPrice: null,
      asOf: null,
    }
  }
  if (!latest) return null
  return {
    kind: "valuation",
    amount: latest.amount,
    date: latest.date,
    label: SOURCE_LABELS[latest.source] ?? latest.source,
    automatic: latest.automatic === 1,
    unitPrice: latest.unitPrice,
    asOf: latest.asOf,
  }
}

/** `valuations`: the asset's own, by ascending date. `days`: the day each history month is read at. */
const assetItem = (asset: AssetRow, valuations: ReadonlyArray<ValuationRow>, days: ReadonlyArray<Day>, today: Day, trend: CoinTrend | null): WealthItem => {
  const source = asset.source
  // Computed once for today and every month of the history.
  const schedule = source.kind === "loan" ? loanSchedule(source) : []
  const values: AssetValues = {
    purchase: asset.purchaseAmount === null ? null : { amount: asset.purchaseAmount, date: asset.purchaseDate },
    declared: asset.declaredAmount === null ? null : { amount: asset.declaredAmount, date: asset.declaredDate },
    estimateAt:
      source.kind === "loan"
        ? (day) => (day < loanStartDate(source) ? null : { amount: loanBalanceAt(source, schedule, day), date: day })
        : (day) => latestOn(valuations, day),
    retained: asset.retained,
  }
  const sign = asset.isLiability ? -1 : 1
  const ownedPart = (amount: number | undefined) => sign * applyShare(amount ?? 0, asset.share)
  const retainedToday = retainedValueAt(values, today)
  const estimate = estimateOf(source, valuations.at(-1), today, schedule)
  return {
    id: asset.id,
    kind: "asset",
    name: asset.name,
    type: asset.type,
    bucket: BUCKET_OF_TYPE[asset.type],
    subtitle: asset.subtitle,
    isLiability: asset.isLiability,
    purchase: values.purchase,
    declared: values.declared,
    estimate,
    retained: asset.retained,
    retainedUsed: retainedToday?.kind ?? null,
    share: asset.share,
    value: ownedPart(retainedToday?.amount),
    history: days.map((d) => ownedPart(retainedValueAt(values, d)?.amount)),
    stale: source.kind === "manual" && estimate !== null && diffDays(estimate.date, today) > STALE_MANUAL_DAYS,
    source,
    notes: asset.notes,
    trend,
  }
}

/**
 * The open accounts' lines, and the history of the closed ones: a closed account leaves the list
 * but still counts in the months it held money. Past months read the balance at their end, the
 * current one today's.
 */
const accountItems = (accounts: ReadonlyArray<AccountRow>, monthly: ReadonlyArray<MonthlyTotal>, months: ReadonlyArray<Month>, today: Day) => {
  const current = monthOf(today)
  const totalsByAccount = groupBy(monthly, (r) => r.accountId)
  const open: WealthItem[] = []
  const closed: WealthOverview["closed"] = []
  const excluded: WealthItem[] = []
  for (const account of accounts) {
    let running = account.opening
    let i = 0
    const totals = totalsByAccount.get(account.id) ?? []
    const history = months.map((m) => {
      if (m === current) return account.balance
      while (i < totals.length && totals[i]!.month <= m) running += totals[i++]!.total
      return running
    })
    const type: AssetType = account.kind === "investment" ? "investment" : "cash"
    if (account.closed) {
      if (account.inNetWorth) closed.push({ type, history })
      continue
    }
    ;(account.inNetWorth ? open : excluded).push({
      id: account.id,
      kind: "account",
      name: account.name,
      type,
      bucket: BUCKET_OF_TYPE[type],
      subtitle: account.offBudget ? "Compte hors budget" : "Compte du budget",
      isLiability: false,
      purchase: null,
      declared: null,
      estimate: { kind: "account", amount: account.balance, date: today, label: "Compte suivi", automatic: true, unitPrice: null, asOf: null },
      retained: "estimated",
      retainedUsed: "estimated",
      share: FULL_SHARE,
      value: account.balance,
      history,
      stale: false,
      source: null,
      notes: null,
      trend: null,
    })
  }
  return { open, closed, excluded }
}

/** Why an asset's valuation source cannot be used, or null. Also guards restored backups. */
export const sourceProblem = (type: string, s: ValuationSource): string | null => {
  const positive = (n: number) => Number.isFinite(n) && n > 0
  if (type === "loan" && s.kind !== "loan") return "Un emprunt se décrit par son capital, son taux et sa durée."
  if (s.kind === "loan") {
    if (type !== "loan") return "Le tableau d'amortissement est réservé aux emprunts."
    if (!positive(s.principal) || !positive(s.months) || !(Number.isFinite(s.annualRatePct) && s.annualRatePct >= 0) || !isDay(s.firstPaymentDate)) {
      return "Renseigne le capital, le taux, la durée et la date de 1re échéance de l'emprunt."
    }
    const changes = loanChangesProblem(s)
    if (changes) return changes
  }
  if ((s.kind === "crypto" || s.kind === "stock") && !positive(s.quantity)) return "La quantité doit être positive."
  if (s.kind === "crypto" && s.coinId.trim() === "") return "Choisis une crypto-monnaie."
  if (s.kind === "stock" && s.symbol.trim() === "") return "Choisis un titre coté."
  if (s.kind === "real_estate" && (!/^\w{5}$/.test(s.inseeCode) || !positive(s.surface))) return "Choisis une commune et indique la surface."
  return null
}

export class Wealth extends Context.Service<
  Wealth,
  {
    readonly overview: Effect.Effect<WealthOverview, DbError>
    /** The overview without the accounts, which are read from every operation of their history. */
    readonly assetsOverview: Effect.Effect<WealthOverview, DbError>
    create(input: AssetInput): Effect.Effect<string, DbError | Invalid>
    update(id: string, input: AssetInput): Effect.Effect<void, DbError | Invalid | NotFound>
    remove(id: string): Effect.Effect<void, DbError>
    addValuation(input: { assetId: string; date: Day; amount: number }): Effect.Effect<void, DbError | Invalid | NotFound>
    coinHistory(coinId: string): Effect.Effect<CoinHistory, DbError>
    /** Changes installments of a loan's amortization schedule, alone or onward; a null payment goes back to the computed one. */
    setLoanPayments(id: string, changes: ReadonlyArray<LoanPaymentChange>): Effect.Effect<void, DbError | Invalid | NotFound>
    /**
     * Fetches automatic estimates (crypto, quotes, DVF) for the assets that are due, or for `ids`
     * regardless of age. One request per source, not per asset, where the source allows it.
     */
    refresh(options?: { ids?: ReadonlyArray<string> }): Effect.Effect<RefreshResult, DbError>
  }
>()("runway/server/services/Wealth") {
  static readonly layer = Layer.effect(
    Wealth,
    Effect.gen(function* () {
      const db = yield* Db
      const settings = yield* Settings
      const market = yield* MarketData

      const loadAssets = db
        .use((orm) => orm.select().from(assets).where(eq(assets.archived, false)))
        .pipe(Effect.map((rows) => rows.map((a) => ({ ...a, source: readSource(a.source) }))))

      // Everything in the history window, plus the last value before it (the starting point).
      const loadValuations = (since: Day) =>
        db.use(async (_, d1) => {
          const { results } = await d1
            .prepare(
              `SELECT v.asset_id AS assetId, v.date, v.amount, v.source, v.automatic, v.unit_price AS unitPrice, v.as_of AS asOf
               FROM asset_valuations v
               WHERE v.date >= ?1
                  OR v.date = (SELECT MAX(v2.date) FROM asset_valuations v2 WHERE v2.asset_id = v.asset_id AND v2.date < ?1)
               ORDER BY v.asset_id, v.date, v.automatic DESC`,
            )
            .bind(since)
            .all<ValuationRow>()
          return results
        })

      const coinTrends = db
        .use((_, d1) =>
          d1
            .prepare(
              `SELECT id, trend_date AS date, change_24h AS change24h, change_7d AS change7d, sparkline
               FROM coins
               WHERE trend_date IS NOT NULL AND id IN (
                 SELECT json_extract(source, '$.coinId') FROM assets WHERE archived = 0 AND json_extract(source, '$.kind') = 'crypto'
               )`,
            )
            .all<{ id: string; date: Day; change24h: number | null; change7d: number | null; sparkline: string | null }>(),
        )
        .pipe(
          Effect.map(
            ({ results }) =>
              new Map(
                results.map(({ id, sparkline, ...trend }) => {
                  const prices = readSparkline(sparkline)
                  // A table row needs no more than a price every 4 hours.
                  return [id, { ...trend, sparkline: prices.filter((_, i) => i % 4 === (prices.length - 1) % 4) }]
                }),
              ),
          ),
        )

      const lastAutomaticDates = db
        .use((_, d1) =>
          d1
            .prepare("SELECT asset_id AS assetId, MAX(date) AS date FROM asset_valuations WHERE automatic = 1 GROUP BY asset_id")
            .all<{ assetId: string; date: Day }>(),
        )
        .pipe(Effect.map(({ results }) => new Map(results.map((r) => [r.assetId, r.date]))))

      // SQLite reads the other columns from the row holding the MAX.
      const lastValuesBefore = (day: Day) =>
        db
          .use((_, d1) =>
            d1
              .prepare(
                `SELECT asset_id AS assetId, MAX(date) AS date, amount, unit_price AS unitPrice
                 FROM asset_valuations WHERE automatic = 1 AND date < ? GROUP BY asset_id`,
              )
              .bind(day)
              .all<PastValue>(),
          )
          .pipe(Effect.map(({ results }) => new Map(results.map((r) => [r.assetId, r]))))

      // Balances stop at today like the accounts pages; the monthly sums only cover the window.
      const accountRows = (since: Day, today: Day) =>
        db.use(async (_, d1) => {
          const [accounts, monthly] = await d1.batch([
            d1
              .prepare(
                `SELECT a.id, a.name, a.kind, a.off_budget AS offBudget, a.closed, a.in_net_worth AS inNetWorth,
                   COALESCE(SUM(CASE WHEN t.date <= ?2 THEN t.amount END), 0) AS balance,
                   COALESCE(SUM(CASE WHEN t.date < ?1 THEN t.amount END), 0) AS opening
                 FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id AND t.parent_id IS NULL
                 GROUP BY a.id ORDER BY a.off_budget, a.sort_order, a.name COLLATE NOCASE`,
              )
              .bind(since, today),
            d1
              .prepare(
                `SELECT t.account_id AS accountId, substr(t.date, 1, 7) AS month, SUM(t.amount) AS total
                 FROM transactions t
                 WHERE t.parent_id IS NULL AND t.date >= ?1 AND t.date <= ?2 GROUP BY 1, 2 ORDER BY 1, 2`,
              )
              .bind(since, today),
          ])
          return {
            accounts: (accounts?.results ?? []) as AccountRow[],
            monthly: (monthly?.results ?? []) as MonthlyTotal[],
          }
        })

      const overviewOf = (withAccounts: boolean) =>
        Effect.gen(function* () {
          const today = yield* settings.today
          const current = monthOf(today)
          const months = monthRange(addMonths(current, -HISTORY_MONTHS), current)
          // Past months are read at their last day, the current one today.
          const days = months.map((m) => (m === current ? today : lastDay(m)))
          const [rows, valuations, lastAuto, trends, accountData] = yield* Effect.all(
            [
              loadAssets,
              loadValuations(days[0]!),
              lastAutomaticDates,
              coinTrends,
              withAccounts ? accountRows(firstDay(months[0]!), today) : Effect.succeed({ accounts: [], monthly: [] }),
            ],
            { concurrency: "unbounded" },
          )

          const byAsset = groupBy(valuations, (v) => v.assetId)
          const accounts = accountItems(accountData.accounts, accountData.monthly, months, today)
          const trendOf = (a: AssetRow) => (a.source.kind === "crypto" ? (trends.get(a.source.coinId) ?? null) : null)
          const items = [...rows.map((a) => assetItem(a, byAsset.get(a.id) ?? [], days, today, trendOf(a))), ...accounts.open]
          const closed = accounts.closed

          const history = months.map((_, i) => items.reduce((sum, item) => sum + item.history[i]!, 0) + closed.reduce((sum, c) => sum + c.history[i]!, 0))
          const netWorth = items.reduce((sum, item) => sum + item.value, 0)
          const change = historyChange(history, months, netWorth)
          return {
            today,
            months,
            netWorth,
            change,
            allocation: allocation(items),
            history,
            items,
            closed,
            excluded: accounts.excluded,
            // A coin CoinGecko no longer lists is marked as tried today, so it does not refresh on every visit.
            needsRefresh: rows.some(
              (a) => refreshDue(a.source, lastAuto.get(a.id) ?? null, today) && !(a.source.kind === "crypto" && trends.get(a.source.coinId)?.date === today),
            ),
          } satisfies WealthOverview
        })
      const overview = overviewOf(true).pipe(Effect.withSpan("Wealth.overview"))
      const assetsOverview = overviewOf(false).pipe(Effect.withSpan("Wealth.assetsOverview"))

      const validate = (input: AssetInput): Effect.Effect<AssetInput, Invalid> => {
        const fail = (message: string) => Effect.fail(new Invalid({ message }))
        const name = input.name.trim()
        if (name === "") return fail("Le nom est obligatoire.")
        for (const v of [input.purchase, input.declared]) {
          if (v && (!Number.isInteger(v.amount) || v.amount < 0)) return fail("Les montants doivent être positifs.")
          if (v && v.date !== null && !isDay(v.date)) return fail("Date invalide.")
        }
        if (!isShare(input.share)) return fail("La part détenue doit être comprise entre 0 et 100 %.")
        const problem = sourceProblem(input.type, input.source)
        if (problem) return fail(problem)
        return Effect.succeed({ ...input, name, subtitle: input.subtitle?.trim() || null, notes: input.notes?.trim() || null })
      }

      const columns = (input: AssetInput) => ({
        name: input.name,
        type: input.type,
        isLiability: input.type === "loan",
        subtitle: input.subtitle,
        purchaseAmount: input.purchase?.amount ?? null,
        purchaseDate: input.purchase?.date ?? null,
        declaredAmount: input.declared?.amount ?? null,
        declaredDate: input.declared?.date ?? null,
        retained: input.retained,
        share: input.share,
        source: input.source,
        notes: input.notes,
      })

      /**
       * The first time an asset gets a market price, its past 12 month-ends are priced too, so that
       * the net worth trend means something from day one instead of jumping on the creation day. The
       * month-ends missed since are priced the same way.
       * Best effort: a source without history just leaves the past empty.
       */
      const backfillHistory = Effect.fn("Wealth.backfillHistory")(function* (
        missing: ReadonlyArray<MissingMonthEnds>,
        coinHistories: ReadonlyMap<string, PricePoint[]>,
      ) {
        const rows: Array<{ assetId: string; date: Day; amount: number; source: string; unitPrice: number }> = []
        if (missing.length === 0) return rows
        const keyOf = (s: ValuationSource) =>
          s.kind === "crypto"
            ? `crypto|${s.coinId}`
            : s.kind === "stock"
              ? `stock|${s.symbol}`
              : s.kind === "real_estate"
                ? `dvf|${s.inseeCode}|${s.propertyType}`
                : null
        const keys = [...new Set(missing.flatMap(({ asset }) => keyOf(asset.source) ?? []))]
        const histories = new Map(
          yield* Effect.forEach(
            keys.filter((key) => !key.startsWith("crypto|")),
            (key) => {
              const [kind, id, type] = key.split("|") as [string, string, PropertyType]
              const fetch = kind === "stock" ? market.quoteHistory(id) : market.dvfHistory(id, type)
              return fetch.pipe(
                Effect.option,
                Effect.map((o) => [key, o._tag === "Some" ? o.value : []] as const),
              )
            },
            { concurrency: 4 },
          ),
        )
        for (const [coinId, points] of coinHistories) histories.set(`crypto|${coinId}`, points)
        for (const { asset, known, days } of missing) {
          const s = asset.source
          const key = keyOf(s)
          if (!key || s.kind === "manual" || s.kind === "loan") continue
          const points = histories.get(key)
          if (!points) continue
          const factor = s.kind === "real_estate" ? s.surface : s.quantity
          const source = s.kind === "crypto" ? "coingecko" : s.kind === "stock" ? "yahoo" : "dvf"
          for (const day of days) {
            const point = latestOn(points, day)
            if (!point || (known && point.date <= known.date)) continue
            // The quantity may have been edited since: the last known value carries the one held then.
            const amount = known?.unitPrice ? (known.amount * point.price) / known.unitPrice : point.price * factor * 100
            rows.push({ assetId: asset.id, date: day, amount: Math.round(amount), source, unitPrice: point.price })
          }
        }
        return rows
      })

      /** The last year of daily prices, which also covers the 12 month-ends the backfill prices. */
      const readCoinPrices = (coinIds: ReadonlyArray<string>, today: Day) =>
        db.use(async (_, d1) => {
          const { results } = await d1
            .prepare(
              `SELECT coin_id AS coinId, date, price FROM coin_prices
               WHERE coin_id IN (SELECT value FROM json_each(?1)) AND date >= ?2 ORDER BY coin_id, date`,
            )
            .bind(JSON.stringify(coinIds), addDays(today, -YEAR_DAYS))
            .all<{ coinId: string; date: Day; price: number }>()
          return new Map([...groupBy(results, (r) => r.coinId)].map(([coinId, rows]) => [coinId, rows.map(({ date, price }): PricePoint => ({ date, price }))]))
        })

      /**
       * The daily prices of the last year for `coinIds`. A coin's history is fetched when it never
       * was, or when a day is missing since it last was (no refresh that day): one call covers the
       * days since, however many are missing. The coins to `backfill` go first; those already
       * complete are read back from D1.
       */
      const coinHistories = Effect.fn("Wealth.coinHistories")(function* (coinIds: ReadonlyArray<string>, backfill: ReadonlySet<string>, today: Day) {
        const histories = new Map<string, PricePoint[]>()
        if (coinIds.length === 0) return histories
        const { results } = yield* db.use((_, d1) =>
          d1
            .prepare(
              `SELECT c.id, c.history_date AS historyDate,
                 (SELECT COUNT(*) FROM coin_prices p WHERE p.coin_id = c.id AND p.date > c.history_date AND p.date < ?2) AS daysSince
               FROM coins c WHERE c.id IN (SELECT value FROM json_each(?1))`,
            )
            .bind(JSON.stringify(coinIds), today)
            .all<{ id: string; historyDate: Day | null; daysSince: number }>(),
        )
        const known = new Map(results.map((r) => [r.id, r]))
        const complete = new Set(results.filter((r) => r.historyDate !== null && r.daysSince >= diffDays(r.historyDate, today) - 1).map((r) => r.id))
        const rank = (id: string) => (backfill.has(id) ? 0 : known.get(id)?.historyDate ? 2 : 1)
        const missing = coinIds.filter((id) => !complete.has(id)).toSorted((a, b) => rank(a) - rank(b))
        const writes: D1PreparedStatement[] = []
        let failures = 0
        for (const coinId of missing.slice(0, COIN_HISTORIES_PER_REFRESH)) {
          const since = known.get(coinId)?.historyDate
          const days = since ? Math.min(YEAR_DAYS, diffDays(since, today) + 1) : YEAR_DAYS
          const history = yield* market.cryptoHistory(coinId, days).pipe(Effect.result)
          if (history._tag === "Failure") {
            yield* Effect.logWarning("Historique crypto indisponible", { coinId, message: history.failure.message })
            // Each call may wait for its timeout: a second failure ends the round, the rest waits for the next refresh.
            if (history.failure.rateLimited || ++failures >= 2) break
            continue
          }
          histories.set(coinId, history.success)
          writes.push(
            ...bulkInsertStatements(
              db.d1,
              "coin_prices",
              ["coin_id", "date", "price"],
              history.success.map((p) => [coinId, p.date, p.price]),
              "replace",
            ),
            db.d1
              .prepare("INSERT INTO coins (id, history_date) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET history_date = excluded.history_date")
              .bind(coinId, today),
          )
        }
        if (writes.length > 0) yield* db.batch(writes)
        // A gap fill only brings the recent days: the backfill reads the whole year back from D1.
        const stored = [...backfill].filter((id) => known.get(id)?.historyDate || histories.has(id))
        if (stored.length > 0) {
          const byCoin = yield* readCoinPrices(stored, today)
          for (const [coinId, points] of byCoin) histories.set(coinId, points)
        }
        return histories
      })

      const coinHistory = Effect.fn("Wealth.coinHistory")(function* (coinId: string) {
        const today = yield* settings.today
        const [byCoin, trend] = yield* Effect.all(
          [
            readCoinPrices([coinId], today),
            db.use((_, d1) =>
              d1.prepare("SELECT sparkline, trend_at AS at FROM coins WHERE id = ?").bind(coinId).first<{ sparkline: string | null; at: string | null }>(),
            ),
          ],
          { concurrency: "unbounded" },
        )
        const hourly = readSparkline(trend?.sparkline ?? null)
        return {
          daily: byCoin.get(coinId) ?? [],
          hourly: trend?.at && hourly.length >= 2 ? { at: trend.at, prices: hourly } : null,
        } satisfies CoinHistory
      })

      const refresh = Effect.fn("Wealth.refresh")(function* (options: { ids?: ReadonlyArray<string> } = {}) {
        const today = yield* settings.today
        const [rows, lastAuto, pastValues] = yield* Effect.all([loadAssets, lastAutomaticDates, lastValuesBefore(firstDay(monthOf(today)))], {
          concurrency: "unbounded",
        })
        const wanted = options.ids ? new Set(options.ids) : null
        const due = rows.filter((a) => (wanted ? wanted.has(a.id) && isAutomaticSource(a.source) : refreshDue(a.source, lastAuto.get(a.id) ?? null, today)))
        const failures: RefreshResult["failures"] = []
        const estimates: Array<{ assetId: string; amount: number; source: string; unitPrice: number; asOf?: Month }> = []
        const fail = (a: AssetRow, message: string) => failures.push({ assetId: a.id, name: a.name, message })
        const errorMessage = (e: ExternalError) => e.message

        const crypto = due.flatMap((a) => (a.source.kind === "crypto" ? [{ asset: a, source: a.source }] : []))
        const stocks = due.flatMap((a) => (a.source.kind === "stock" ? [{ asset: a, source: a.source }] : []))
        const homes = due.flatMap((a) => (a.source.kind === "real_estate" ? [{ asset: a, source: a.source }] : []))
        const dvfKeys = [...new Set(homes.map((h) => `${h.source.inseeCode}|${h.source.propertyType}`))]
        const coinIds = [...new Set(crypto.map((c) => c.source.coinId))]
        const none = Effect.succeed(Result.succeed(new Map<string, CoinMarket>()))
        // The three sources are independent: their timeouts add up when called one after another.
        // Together they stay within the 6 connections a Worker may open at once (1 + 3 + 2).
        const [cryptoMarkets, stockPrices, dvfEntries] = yield* Effect.all(
          [
            crypto.length ? market.cryptoMarkets(coinIds).pipe(Effect.result) : none,
            market.quotes([...new Set(stocks.map((s) => s.source.symbol))]),
            Effect.forEach(
              dvfKeys,
              (key) => {
                const [insee, type] = key.split("|") as [string, PropertyType]
                return market.dvfPricePerM2(insee, type).pipe(
                  Effect.result,
                  Effect.map((r) => [key, r] as const),
                )
              },
              { concurrency: 2 },
            ),
          ],
          { concurrency: "unbounded" },
        )

        const priced = cryptoMarkets._tag === "Success" ? cryptoMarkets.success : new Map<string, CoinMarket>()
        const markets = coinIds.flatMap((id) => {
          const m = priced.get(id)
          return m ? [[id, m] as const] : []
        })
        // Missing from a successful answer: CoinGecko no longer lists the coin.
        const unlisted = cryptoMarkets._tag === "Success" ? coinIds.filter((id) => !priced.has(id)) : []
        for (const { asset, source } of crypto) {
          const price = priced.get(source.coinId)?.price
          if (price === undefined) fail(asset, cryptoMarkets._tag === "Failure" ? errorMessage(cryptoMarkets.failure) : "Cours indisponible.")
          else estimates.push({ assetId: asset.id, amount: Math.round(price * source.quantity * 100), source: "coingecko", unitPrice: price })
        }
        for (const { asset, source } of stocks) {
          const price = stockPrices.get(source.symbol)
          if (price === undefined || price._tag === "Failure") {
            fail(asset, price ? errorMessage(price.failure) : `Cours introuvable pour ${source.symbol}.`)
          } else {
            const unitPrice = price.success
            estimates.push({ assetId: asset.id, amount: Math.round(unitPrice * source.quantity * 100), source: "yahoo", unitPrice })
          }
        }
        const dvf = new Map(dvfEntries)
        for (const { asset, source } of homes) {
          const result = dvf.get(`${source.inseeCode}|${source.propertyType}`)!
          if (result._tag === "Failure") fail(asset, errorMessage(result.failure))
          else {
            const { pricePerM2: price, to } = result.success
            estimates.push({ assetId: asset.id, amount: Math.round(price * source.surface * 100), source: "dvf", unitPrice: price, asOf: to })
          }
        }

        const estimated = new Set(estimates.map((e) => e.assetId))
        const missing = due.flatMap((asset): MissingMonthEnds[] => {
          const known = pastValues.get(asset.id)
          const days = estimated.has(asset.id) ? missingMonthEnds(asset, known, today) : []
          return days.length > 0 ? [{ asset, known, days }] : []
        })
        const missingCoins = new Set(missing.flatMap(({ asset }) => (asset.source.kind === "crypto" ? [asset.source.coinId] : [])))
        const histories = yield* coinHistories([...new Set([...missingCoins, ...markets.map(([id]) => id)])], missingCoins, today)
        const backfill = yield* backfillHistory(missing, histories)

        const now = new Date(yield* Clock.currentTimeMillis).toISOString()
        const trends = [
          ...markets.map(([id, m]) => [id, m.change24h, m.change7d, JSON.stringify(m.hourly), m.hourly.length >= 2 ? (m.updatedAt ?? now) : null] as const),
          ...unlisted.map((id) => [id, null, null, null, null] as const),
        ]
        // One automatic estimate per asset and day: a second refresh the same day replaces it.
        yield* db.batch([
          ...trends.map(([id, change24h, change7d, sparkline, at]) =>
            db.d1
              .prepare(
                `INSERT INTO coins (id, trend_date, change_24h, change_7d, sparkline, trend_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT (id) DO UPDATE SET trend_date = excluded.trend_date, change_24h = excluded.change_24h,
                   change_7d = excluded.change_7d, sparkline = excluded.sparkline, trend_at = excluded.trend_at`,
              )
              .bind(id, today, change24h, change7d, sparkline, at),
          ),
          ...bulkInsertStatements(
            db.d1,
            "coin_prices",
            ["coin_id", "date", "price"],
            markets.map(([id, m]) => [id, today, m.price]),
            "replace",
          ),
          ...estimates.flatMap((e) => [
            db.d1.prepare("DELETE FROM asset_valuations WHERE asset_id = ? AND date = ? AND automatic = 1").bind(e.assetId, today),
            db.d1
              .prepare("INSERT INTO asset_valuations (id, asset_id, date, amount, source, unit_price, as_of, automatic) VALUES (?, ?, ?, ?, ?, ?, ?, 1)")
              .bind(newId(), e.assetId, today, e.amount, e.source, e.unitPrice, e.asOf ?? null),
          ]),
        ])
        if (backfill.length === 0) return { updated: estimates.length, failures }
        yield* db.batch([
          // Two refreshes running together both see the history missing: the later one replaces it.
          db.d1
            .prepare(
              `DELETE FROM asset_valuations WHERE automatic = 1
               AND (asset_id, date) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?))`,
            )
            .bind(JSON.stringify(backfill.map((b) => [b.assetId, b.date]))),
          ...bulkInsertStatements(
            db.d1,
            "asset_valuations",
            ["id", "asset_id", "date", "amount", "source", "unit_price", "automatic"],
            backfill.map((b) => [newId(), b.assetId, b.date, b.amount, b.source, b.unitPrice, 1]),
          ),
        ])
        return { updated: estimates.length, failures }
      })

      const create = Effect.fn("Wealth.create")(function* (raw: AssetInput) {
        const input = yield* validate(raw)
        const id = newId()
        yield* db.use((orm) => orm.insert(assets).values({ id, ...columns(input) }))
        // Best effort: once the asset is inserted, nothing may fail the creation, or a retry would
        // add it a second time. The wealth page fetches the missing estimate on its next refresh.
        if (isAutomaticSource(input.source)) {
          yield* refresh({ ids: [id] }).pipe(Effect.catchCause((cause) => Effect.logWarning("Première estimation impossible", { id, cause })))
        }
        return id
      })

      const update = Effect.fn("Wealth.update")(function* (id: string, raw: AssetInput) {
        const input = yield* validate(raw)
        const [before] = yield* db.use((orm) => orm.select({ source: assets.source }).from(assets).where(eq(assets.id, id)))
        if (!before) return yield* new NotFound({ entity: "Bien", id })
        yield* db.use((orm) => orm.update(assets).set(columns(input)).where(eq(assets.id, id)))
        if (isAutomaticSource(input.source) && JSON.stringify(before.source) !== JSON.stringify(input.source)) {
          yield* refresh({ ids: [id] })
        }
      })

      const remove = (id: string) => db.use((orm) => orm.delete(assets).where(eq(assets.id, id))).pipe(Effect.asVoid)

      const addValuation = Effect.fn("Wealth.addValuation")(function* (input: { assetId: string; date: Day; amount: number }) {
        if (!isDay(input.date) || !Number.isInteger(input.amount) || input.amount < 0) {
          return yield* new Invalid({ message: "Indique une date et un montant positif." })
        }
        const today = yield* settings.today
        if (input.date > today) return yield* new Invalid({ message: "Une estimation ne peut pas être datée dans le futur." })
        const [asset] = yield* db.use((orm) => orm.select({ id: assets.id }).from(assets).where(eq(assets.id, input.assetId)))
        if (!asset) return yield* new NotFound({ entity: "Bien", id: input.assetId })
        yield* db.use((orm) =>
          orm.insert(assetValuations).values({
            id: newId(),
            assetId: input.assetId,
            date: input.date,
            amount: input.amount,
            source: "manual",
            automatic: false,
          }),
        )
      })

      const setLoanPayments = Effect.fn("Wealth.setLoanPayments")(function* (id: string, changes: ReadonlyArray<LoanPaymentChange>) {
        const [asset] = yield* db.use((orm) => orm.select({ type: assets.type, source: assets.source }).from(assets).where(eq(assets.id, id)))
        if (!asset) return yield* new NotFound({ entity: "Bien", id })
        if (asset.source.kind !== "loan") return yield* new Invalid({ message: "Le tableau d'amortissement est réservé aux emprunts." })
        if (changes.some((c) => c.onward && c.payment === "interest_only")) {
          return yield* new Invalid({ message: "Une nouvelle mensualité doit être un montant." })
        }
        const source = { ...asset.source, ...applyLoanChanges(asset.source, changes) }
        const problem = sourceProblem(asset.type, source)
        if (problem) return yield* new Invalid({ message: problem })
        yield* db.use((orm) => orm.update(assets).set({ source }).where(eq(assets.id, id)))
      })

      return Wealth.of({
        overview,
        assetsOverview,
        create,
        update,
        remove,
        addValuation,
        coinHistory,
        setLoanPayments,
        refresh,
      })
    }),
  )
}
