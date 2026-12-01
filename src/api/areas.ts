import { Effect, Option, Schema } from 'effect'

import { raceArea, runArea } from '../races/area.ts'
import { Areas } from '../races/areas.ts'
import { totals } from '../races/course.ts'
import { SlugSchema } from '../races/race.ts'
import { Races } from '../races/races.ts'
import { Stats } from '../stats.ts'

import { base, standard } from './base.ts'

// The web pages' calls for a map area of IGN relief and photos (races/areas.ts): a race's course
// or a past run's track, named by the server and boxed from its own course or track, never from
// anything the page sends

const AreaTarget = Schema.Union([
  Schema.Struct({ race: SlugSchema }),
  Schema.Struct({ activity: Schema.Int.check(Schema.isGreaterThan(0)) }),
])
type Target = typeof AreaTarget.Type

const nameOf = (target: Target) =>
  'race' in target ? raceArea(target.race) : runArea(target.activity)

// The box of the course or the track; none without one
const boxOf = (target: Target) =>
  'race' in target
    ? Effect.map(
        Races.use((races) => races.get(target.race)),
        Option.match({ onNone: () => null, onSome: ({ course }) => totals(course).bbox })
      )
    : Effect.map(
        Stats.use((stats) => stats.activity(target.activity)),
        (activity) => activity?.bounds ?? null
      )

export const areas = {
  // How the area's download goes: none before one since the server started
  area: base
    .input(standard(AreaTarget))
    .handler(({ input, context }) =>
      context.run(Areas.use((areas) => areas.progress(nameOf(input))))
    ),

  // The area downloaded, in the background (only what no local area holds yet): its progress,
  // none for a race or an activity without a course or a route
  buildArea: base.input(standard(AreaTarget)).handler(({ input, context }) =>
    context.run(
      Effect.gen(function* () {
        const bbox = yield* boxOf(input)
        if (bbox === null) return null
        return yield* Areas.use((areas) => areas.build(nameOf(input), bbox))
      })
    )
  ),
}
