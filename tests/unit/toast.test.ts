import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { makeToastStore } from "#components/toast"

describe("toast", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal("window", {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const shown = (store: ReturnType<typeof makeToastStore>, id: number) => store.state().toasts.some((t) => t.id === id)

  it("goes away after its duration", () => {
    const store = makeToastStore()
    store.show("Enregistré", { duration: 1000 })
    const { id } = store.state().toasts.at(-1)!
    vi.advanceTimersByTime(1000)
    expect(shown(store, id)).toBe(false)
  })

  it("keeps the rest of its time while held", () => {
    const store = makeToastStore()
    store.show("Supprimée", { duration: 1000 })
    const { id } = store.state().toasts.at(-1)!
    vi.advanceTimersByTime(600)
    store.hold(id, true)
    vi.advanceTimersByTime(10_000)
    expect(shown(store, id)).toBe(true)

    store.hold(id, false)
    vi.advanceTimersByTime(399)
    expect(shown(store, id)).toBe(true)
    vi.advanceTimersByTime(1)
    expect(shown(store, id)).toBe(false)
  })

  it("keeps an undo offer while a dialog hides it, but lets a notice run out", () => {
    const store = makeToastStore()
    store.setDialogOpen(true)
    store.show("Opération supprimée", { undoId: "u1", duration: 1000 })
    store.show("Enregistré", { duration: 1000 })
    vi.advanceTimersByTime(5000)
    expect(store.state().toasts.map((t) => t.message)).toEqual(["Opération supprimée"])
    store.setDialogOpen(false)
    vi.advanceTimersByTime(1000)
    expect(store.state().toasts).toEqual([])
  })

  it("shows one toast for the same load error", () => {
    const store = makeToastStore()
    store.showOnce("Chargement impossible : x", { tone: "error" })
    store.showOnce("Chargement impossible : x", { tone: "error" })
    expect(store.state().toasts).toHaveLength(1)
  })
})
