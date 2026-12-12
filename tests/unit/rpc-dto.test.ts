import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { dto } from "#domain/rpc"

// The RPC server encodes every success with this JSON codec before sending it.
const encode = Schema.encodeUnknownSync(Schema.toCodecJson(dto<unknown>()))

describe("dto", () => {
  it("sends a call that returns nothing", () => {
    expect(encode(undefined)).toBeNull()
  })

  it("drops undefined fields and nulls undefined array items, like JSON.stringify", () => {
    const value = { a: undefined, b: 1, nested: { c: undefined, d: [1, undefined] } }
    expect(encode(value)).toEqual({ b: 1, nested: { d: [1, null] } })
    expect(value.nested.d[1]).toBeUndefined()
  })

  it("keeps a JSON value as it is", () => {
    const value = { rows: [{ id: "a", amount: 1 }], next: null }
    expect(encode(value)).toBe(value)
  })
})
