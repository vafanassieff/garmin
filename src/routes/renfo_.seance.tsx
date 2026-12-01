import { createFileRoute, Link } from '@tanstack/react-router'

import { api } from '#src/api/client.ts'
import { SessionPlayer } from '#src/components/session-player.tsx'

// One strength session, guided set after set (see the session player): the programme's (A, B… at
// the gym or at home) or one of the home sessions with a chair. Its sets go to the logbook.

type Search = {
  readonly source: 'program' | 'home'
  readonly id: string
  readonly variant: 'gym' | 'maison'
}

export const Route = createFileRoute('/renfo_/seance')({
  validateSearch: (search: Record<string, unknown>): Search => ({
    source: search['source'] === 'home' ? 'home' : 'program',
    id:
      typeof search['id'] === 'string' && /^[A-Za-z0-9-]{1,40}$/u.test(search['id'])
        ? search['id']
        : 'A',
    variant: search['variant'] === 'maison' ? 'maison' : 'gym',
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => api.web.strengthRun(deps),
  head: () => ({ meta: [{ title: 'Garmin · séance' }] }),
  component: Seance,
})

function Seance() {
  const session = Route.useLoaderData()
  return (
    <main className="seance-page">
      <p className="note">
        <Link to="/renfo">← Renfo</Link>
      </p>
      {session === null ? (
        <div className="card">
          <h2>Séance introuvable</h2>
          <p className="note">
            Pas de séance de ce nom, ou aucune phase du programme ne la prévoit.
          </p>
        </div>
      ) : (
        <SessionPlayer key={`${session.source}/${session.session}`} session={session} />
      )}
    </main>
  )
}
