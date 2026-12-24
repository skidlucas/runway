import type { ChartRendererHostOptions } from "@tanstack/charts"
import { createChartRendererAdapter } from "@tanstack/charts/adapter/renderer"
import { renderChartSvg } from "@tanstack/charts/svg"
import { createSvgChartRenderer } from "@tanstack/charts/svg/renderer"
import { Effect, Queue, Stream } from "effect"
import { type Command, Mount } from "effect/ui"
import type { Html } from "effect/ui/html"

// oxlint-disable-next-line typescript/no-explicit-any -- a definition's datum type is its own, the host takes any.
type HostOptions = ChartRendererHostOptions<any, any, any>

/** What a chart mount builds from its args: everything the TanStack host takes but its renderer and ids. */
export type ChartOptions = Omit<HostOptions, "renderer" | "idPrefix">

const renderer = createSvgChartRenderer(renderChartSvg)
let nextChartId = 0

/**
 * A TanStack chart drawn on the element it is mounted on, rebuilt from its args at each change.
 *
 * The args carry plain data (they are compared and logged as such); `build` turns them into the chart
 * definition with its callbacks. `select` reports a clicked point: the mount streams what it is given.
 * Draw its host with `chartHost`, which gives it the height and the class the chart theme needs.
 */
export const chartMount = <const Name extends string, const In extends Command.ArgsInput, A = never>(
  name: Name,
  args: In,
  build: (args: Command.ArgsOf<In>, select: (selected: A) => void) => ChartOptions,
) =>
  Mount.makeStream(name, { args }, (node: HTMLElement, _initial, changes) =>
    Stream.callback<A>((queue) =>
      Effect.gen(function* () {
        const surface = node.ownerDocument.createElement("div")
        surface.className = "ts-chart-surface"
        surface.style.width = "100%"
        surface.style.height = "100%"
        node.appendChild(surface)
        const idPrefix = `ts-chart-${++nextChartId}`
        const select = (selected: A) => void Queue.offerUnsafe(queue, selected)
        let adapter: ReturnType<typeof createChartRendererAdapter<unknown>> | undefined
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            adapter?.destroy()
            surface.remove()
          }),
        )
        yield* Stream.runForEach(changes, (current) =>
          Effect.sync(() => {
            const options: HostOptions = { ...build(current, select), renderer, idPrefix }
            if (adapter) adapter.update(options)
            else {
              adapter = createChartRendererAdapter(options)
              adapter.mount(surface)
            }
          }),
        ).pipe(Effect.forkScoped)
      }),
    ),
  )

/**
 * The element a chart mount draws on. The view owns its class, so `ts-chart-host` (which themes the
 * tooltip) is set here rather than by the mount: a re-render would drop a class the mount added.
 */
export const chartHost = <M, R>(
  h: Html.H<M>,
  mount: Mount.Issued<NoInfer<M>, R, HTMLDivElement, never>,
  options: { readonly height: number; readonly class?: string | false | undefined },
) =>
  h.div
    .class("ts-chart-host relative w-full", options.class)
    .style({ height: `${options.height}px` })
    .onMount(mount)
