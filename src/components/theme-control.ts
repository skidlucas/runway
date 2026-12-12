import { Effect, Schema, Stream } from "effect"
import { Subscription, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { applyTheme, readTheme, ThemePref } from "./theme.ts"
import { Segmented } from "./ui.ts"

const ThemeMessage = UiSchema.TaggedEnum({ Read: { pref: ThemePref }, Picked: { pref: ThemePref } })

/** Picks the theme. The choice lives in the browser: the server draws "Système", then the saved one shows. */
export const ThemeControl = Html.component({
  name: "ThemeControl",
  model: Schema.Struct({ pref: ThemePref }),
  message: ThemeMessage,
}).make({
  init: () => ({ pref: "system" }),
  update: {
    Read: ($, { pref }) => $.evolve({ pref }),
    Picked: ($, { pref }) => $.evolve({ pref }).run(applyTheme(pref)),
  },
  subscriptions: () => [Subscription.make("saved-theme", Stream.fromEffect(Effect.sync(() => ThemeMessage.Read({ pref: readTheme() }))))],
  view: (h, m) =>
    Segmented(h, {
      value: m.pref,
      onChange: (pref) => ThemeMessage.Picked({ pref }),
      options: [
        { value: "system", label: "Système" },
        { value: "light", label: "Clair" },
        { value: "dark", label: "Sombre" },
      ],
    }),
})
