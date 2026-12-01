import { createFileRoute, Link } from '@tanstack/react-router'

import { api } from '#src/api/client.ts'
import { DemoView } from '#src/components/session-player.tsx'

// Every exercise the app runs, shown done: the programme's at the gym and at home, the home
// sessions', the warm-ups' and stretches', each with its animation and how to do it
export const Route = createFileRoute('/renfo_/exercices')({
  loader: () => api.web.strengthLibrary(),
  head: () => ({ meta: [{ title: 'Garmin · exercices' }] }),
  component: Exercises,
})

function Exercises() {
  const entries = Route.useLoaderData()
  return (
    <main className="exercises-page">
      <p className="note">
        <Link to="/renfo">← Renfo</Link>
      </p>
      <h1>Exercices</h1>
      <p className="sub">
        Tous les exercices des séances, montrés faits : l’animation Garmin quand elle existe, sinon
        un dessin au trait.
      </p>
      <div className="grid cols-3">
        {entries.map((entry) => (
          <div className="card exercise" key={entry.id}>
            <h2>{entry.name}</h2>
            <DemoView demo={entry.demo} name={entry.name} lazy />
            <p className="note">{entry.cue}</p>
            <p className="note muted">{entry.where.join(' · ')}</p>
          </div>
        ))}
      </div>
    </main>
  )
}
