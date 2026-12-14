import { Schema } from "effect"
import { expect, it } from "vitest"
import { clipSignals } from "../src/server/clipSignals.ts"
import { ClipSignals } from "../src/shared/librarySchema.ts"

const signals = (...samples: Record<string, string>[]) =>
  clipSignals(
    {
      frames: [50],
      pointer: [],
      samples: [],
      tracks: [
        {
          id: 1,
          name: "test",
          changes: samples.map((css, i) => ({ ms: 100 + i * 10, css })),
        },
      ],
    },
    1000,
  )

it("keeps effect boundaries separate from commas in linear stops and step positions", () => {
  const result = signals(
    {
      activeTiming:
        "150ms delay -5ms linear(0, 0.6 20% 40%, 1.2 80%, 1),230ms delay 0ms steps(3, jump-both)",
    },
    {
      "animation 1": JSON.stringify({ duration: 300, easing: "step-start" }),
      "animation 2": JSON.stringify({ duration: 230, easing: "steps(3, jump-both)" }),
    },
  )
  expect(result.timings).toEqual([
    { startMs: 50, timing: "230ms steps(3, jump-both)" },
    { startMs: 50, timing: "150ms linear(0, 0.6 20% 40%, 1.2 80%, 1) · -5ms delay" },
    { startMs: 60, timing: "300ms step-start" },
  ])
  expect(Schema.is(ClipSignals)(result)).toBe(true)
})

it("accepts CSS step keywords and bounded overshoot", () => {
  for (const easing of [
    "step-end",
    "steps(1)",
    "steps(3, start)",
    "steps(3,end)",
    "steps(2, jump-none)",
    "steps(4, jump-start)",
    "steps(4, jump-end)",
    "cubic-bezier(.1,-2,.9,1.3)",
    "linear(0 0%, -1e-4 5%, 1 100%)",
  ])
    expect(signals({ activeTiming: `300ms delay 0ms ${easing}` }).timings).toEqual([
      { startMs: 50, timing: `300ms ${easing}` },
    ])
})

it("ignores malformed, oversize and out-of-range effects without coercing legacy fields", () => {
  const result = signals(
    ...[
      "steps(0)",
      "steps(1,jump-none)",
      "steps(2.5,end)",
      "steps(3,private)",
      "cubic-bezier(0,1)",
      "cubic-bezier(1.1,0,1,1)",
      "linear(0,,1)",
      "linear(1)",
      "linear(0, 1 2% 3% 4%)",
      "linear(0, private 20%, 1)",
      "linear(0,\n1)",
      "linear(0,1e999)",
      "linear(0, 50, var(--private))",
      `linear(0,${" 1,".repeat(42)} 1)`,
    ].map((easing) => ({ activeTiming: `150ms delay 0ms ${easing}` })),
    { activeTiming: "360001ms delay 0ms linear, 300ms delay -360001ms ease" },
    {
      "animation 1": JSON.stringify({ duration: 100, delay: "3", easing: "linear" }),
      "animation 2": JSON.stringify({ duration: 100, delay: {}, easing: "linear" }),
      "animation 3": '{"duration":100,"easing":"linear","delay":1e999}',
    },
  )
  expect(result.timings).toEqual([])
})

it("indexes computed CSS Color 4 with visible alpha alongside legacy RGB", () => {
  for (const color of [
    "oklch(62% 0.25 31.5 / 85%)",
    "oklab(0.7 -0.02 1e-5)",
    "lab(45 -12 23)",
    "lch(52 14 20deg)",
    "hsl(32 40% 50%)",
    "hwb(180 10% 12%)",
    "color(display-p3 1 0.2 0 / .75)",
    "color(srgb-linear -0.02 0.25 1.1)",
    "color(xyz-d65 .1 .2 .3)",
    "rgba(10, 20, 30, 0.25)",
    "rgb(0 0 0 / 1%)",
  ]) {
    const result = signals({ color }, { backgroundColor: color })
    expect(result.colors).toEqual([color])
    expect(Schema.is(ClipSignals)(result)).toBe(true)
  }
})

it("excludes transparent, malformed, private and overlong colour values", () => {
  const colors = [
    "rgba(1,2,3,0)",
    "rgb(1 2 3 / 0%)",
    "oklch(50% 0.1 40 / 0.0)",
    "color(display-p3 .5 0 1 / 2)",
    "color(--private 1 1 1)",
    "color(private 0 0 0)",
    "oklab(1 1e999 0)",
    "oklch(0.5 -1 0)",
    "oklch(1 2 3 4)",
    "lab(1 2 3 / .5 / 1)",
    "rgb(256, 2, 1)",
    "rgb(1, 2%, 3)",
    "rgba(,,,)",
    "rgb(0 0 0) private",
    "color(srgb 0 var(--secret) 1)",
    `oklab(0.${"1".repeat(40)} 0 0)`,
  ]
  expect(signals(...colors.map((color) => ({ color }))).colors).toEqual([])
})
