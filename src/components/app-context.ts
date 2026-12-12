import { Schema } from "effect"
import { Component } from "effect/ui"

/**
 * What the whole app shares with its pages: today's date in the browser's time zone (it moves
 * at midnight and when the tab comes back) and whether the screen is a phone's.
 */
export const AppContext = Component.define({
  name: "AppContext",
  props: Schema.Struct({ today: Schema.String, mobile: Schema.Boolean }),
  model: Schema.Null,
  message: Schema.Never,
  shares: { value: ({ props }) => ({ today: props.today, mobile: props.mobile }) },
}).make({ init: () => null, update: ($) => $.model })
