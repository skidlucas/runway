import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Accounts } from "#server/services/accounts"
import { Categories } from "#server/services/categories"
import { type CaptureClear, type CaptureEntry, Entries } from "#server/services/entries"
import { Transactions } from "#server/services/transactions"
import { createHarness, type Harness } from "./harness"

const TODAY = "2026-10-04"

describe("Entries.recordMany", () => {
  let h: Harness
  let checking: string
  let savings: string
  let groceries: string
  let leisure: string

  beforeAll(async () => {
    h = await createHarness({ now: `${TODAY}T10:00:00Z` })
    await h.run(Categories.use((c) => c.createStarterSet))
    ;[groceries, leisure] = (await h.run(Categories.use((c) => c.tree))).filter((g) => !g.isIncome).flatMap((g) => g.categories.map((c) => c.id)) as [
      string,
      string,
    ]
    const account = (name: string) =>
      h.run(Accounts.use((a) => a.create({ name, kind: "checking", offBudget: false, startingBalance: 0, startingDate: "2026-01-01" })))
    checking = await account("Courant")
    savings = await account("Livret")
  }, 60_000)
  afterAll(() => h?.dispose())

  const entry = (over: Partial<CaptureEntry> = {}): CaptureEntry => ({
    id: crypto.randomUUID(),
    date: TODAY,
    amount: -1_000,
    payee: { kind: "name", name: "Boulangerie" },
    categoryId: groceries,
    cleared: true,
    importedPayee: "CB BOULANGERIE LYON FR",
    ...over,
  })
  const send = (entries: ReadonlyArray<CaptureEntry>, clear: ReadonlyArray<CaptureClear> = []) =>
    Entries.use((e) => e.recordMany({ accountId: checking, entries, clear }))
  const rows = async () =>
    (await h.d1.prepare("SELECT * FROM transactions ORDER BY date DESC, created_at DESC, id DESC").all<Record<string, unknown>>()).results
  const row = async (id: string) => (await rows()).find((r) => r.id === id)
  const added = async (ids: ReadonlyArray<string>) => (await rows()).filter((r) => ids.includes(String(r.id)))

  it("records what the review shows, with the bank's text and no rule applied", async () => {
    const [bought, waiting] = [entry(), entry({ categoryId: null, cleared: false })]
    expect(await h.run(send([bought, waiting]))).toEqual({ added: 2, cleared: 0 })
    expect(await row(bought.id)).toMatchObject({ amount: -1_000, category_id: groceries, cleared: 1, imported_payee: "CB BOULANGERIE LYON FR" })
    expect(await row(waiting.id)).toMatchObject({ category_id: null, cleared: 0 })
    expect((await row(bought.id))?.payee_id).toBe((await row(waiting.id))?.payee_id)
  })

  it("adds nothing twice when sent again, a transfer and a split included", async () => {
    const entries = [
      entry({ payee: { kind: "transfer", accountId: savings }, categoryId: null }),
      entry({
        categoryId: null,
        splits: [
          { amount: -600, categoryId: groceries, notes: null },
          { amount: -400, categoryId: leisure, notes: "Jeu" },
        ],
      }),
    ]
    const before = (await rows()).length
    expect(await h.run(send(entries))).toEqual({ added: 2, cleared: 0 })
    expect((await rows()).length).toBe(before + 5)
    expect(await h.run(send(entries))).toEqual({ added: 0, cleared: 0 })
    expect(await h.run(send([...entries, entry()]))).toEqual({ added: 1, cleared: 0 })
    expect((await rows()).length).toBe(before + 6)
  })

  it("adds nothing twice when sent twice at once", async () => {
    const entries = [entry(), entry()]
    const before = (await rows()).length
    const results = await Promise.allSettled([h.run(send(entries)), h.run(send(entries))])
    expect(results.some((r) => r.status === "fulfilled")).toBe(true)
    expect((await rows()).length).toBe(before + 2)
  })

  it("writes nothing when a row is refused, and names it", async () => {
    const before = await rows()
    const waiting = before.find((r) => r.cleared === 0 && r.account_id === checking && r.parent_id === null)!
    const clear = [{ id: String(waiting.id), date: String(waiting.date), amount: Number(waiting.amount) }]
    await expect(h.run(send([entry(), entry({ date: "2026-10-05", importedPayee: "CB DEMAIN" }), entry()], clear))).rejects.toThrow("CB DEMAIN")
    const unbalanced = entry({ importedPayee: "CB MARCHE", splits: [{ amount: -600, categoryId: groceries }] })
    await expect(h.run(send([entry(), unbalanced], clear))).rejects.toThrow("CB MARCHE")
    const twice = entry()
    await expect(h.run(send([twice, twice]))).rejects.toThrow("deux fois")
    expect(await rows()).toEqual(before)
  })

  it("clears an operation only as the review showed it", async () => {
    const create = (over: { amount?: number; accountId?: string } = {}) =>
      h.run(Transactions.use((t) => t.create({ accountId: checking, date: "2026-10-02", amount: -2_500, payee: { kind: "none" }, categoryId: null, ...over })))
    const [same, changed, elsewhere] = [await create(), await create({ amount: -2_600 }), await create({ accountId: savings })]
    const shown = (id: string) => ({ id, date: "2026-10-02", amount: -2_500 })
    expect(await h.run(send([], [same, changed, elsewhere].map(shown)))).toEqual({ added: 0, cleared: 1 })
    expect((await added([same, changed, elsewhere])).map((r) => [r.id, r.cleared]).sort()).toEqual(
      [
        [same, 1],
        [changed, 0],
        [elsewhere, 0],
      ].sort(),
    )
    expect(await h.run(send([], [shown(same)]))).toEqual({ added: 0, cleared: 0 })
  })

  it("clears the lines of a split with it, and counts one operation", async () => {
    const id = await h.run(
      Transactions.use((t) =>
        t.create({
          accountId: checking,
          date: TODAY,
          amount: -3_000,
          payee: { kind: "none" },
          splits: [
            { amount: -1_000, categoryId: groceries },
            { amount: -2_000, categoryId: leisure },
          ],
        }),
      ),
    )
    expect(await h.run(send([], [{ id, date: TODAY, amount: -3_000 }]))).toEqual({ added: 0, cleared: 1 })
    expect((await rows()).filter((r) => r.id === id || r.parent_id === id).map((r) => r.cleared)).toEqual([1, 1, 1])
  })

  it("keeps the order of the screen within a day", async () => {
    const entries = Array.from({ length: 12 }, (_, i) => entry({ amount: -100 - i, date: "2026-09-15" }))
    await h.run(send(entries))
    const { rows: listed } = await h.run(Transactions.use((t) => t.list({ accountId: checking, from: "2026-09-15", to: "2026-09-15" })))
    expect(listed.map((r) => r.amount)).toEqual(entries.map((e) => e.amount))
  })

  it("asks the database as many times for 60 rows as for one", async () => {
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        entry({ date: "2026-08-15", payee: i % 3 === 0 ? { kind: "transfer", accountId: savings } : { kind: "name", name: `Commerce ${n}-${i}` } }),
      )
    const one = await h.statementsOf(send([...many(1), entry({ date: "2026-08-15", payee: { kind: "name", name: "Seul" } })]))
    const sixty = await h.statementsOf(send(many(60)))
    expect(sixty.value).toEqual({ added: 60, cleared: 0 })
    expect(sixty.statements).toBe(one.statements)
  })
})
