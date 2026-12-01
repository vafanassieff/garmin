import { useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { api } from '#src/api/client.ts'

import { fmt } from './format.ts'

// The download of a map area from IGN by the server (races/areas.ts): a race's course or a past
// run's track. Its progress polled every 2 s while it runs; once done, the page's data loaded
// again, so its map is rebuilt on the area's own tiles.

export type AreaTarget = { readonly race: string } | { readonly activity: number }
type Progress = NonNullable<Awaited<ReturnType<typeof api.web.area>>>

const POLL_MS = 2000
// areas.ts's own, not imported: that module is the server's
const RUNNING: ReadonlySet<Progress['phase']> = new Set(['queued', 'relief', 'photos'])

// `enabled` false: nothing asked of the server (the page has its area already)
export const useAreaDownload = (target: AreaTarget, enabled = true) => {
  const router = useRouter()
  const [progress, setProgress] = useState<Progress | null>(null)
  const [asking, setAsking] = useState(false)
  const key = JSON.stringify(target)
  const running = progress !== null && RUNNING.has(progress.phase)

  // A build already under way (a race's, started when its course was written): shown at once
  useEffect(() => {
    if (!enabled) return
    let live = true
    const look = async () => {
      const found = await api.web.area(target)
      if (live && found !== null && RUNNING.has(found.phase)) setProgress(found)
    }
    look().catch((error: unknown) => console.warn('area', error))
    return () => {
      live = false
    }
    // The target by value: a page passes a new object at each render
  }, [key, enabled])

  useEffect(() => {
    if (!running) return
    const poll = async () => {
      const next = await api.web.area(target)
      if (next === null) return
      setProgress(next)
      if (next.phase === 'done') await router.invalidate()
    }
    // A missed poll: the next one asks again
    const timer = setInterval(() => {
      poll().catch((error: unknown) => console.warn('area', error))
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [running, key, router])

  const begin = async () => {
    setAsking(true)
    try {
      const started = await api.web.buildArea(target)
      setProgress(started)
      if (started?.phase === 'done') await router.invalidate()
    } catch {
      setProgress({
        area: '',
        phase: 'failed',
        done: 0,
        total: 0,
        error: 'le serveur n’a pas répondu',
      })
    } finally {
      setAsking(false)
    }
  }
  const start = () => void begin()

  return { progress, running, busy: running || asking, start }
}

const STAGES: Record<Progress['phase'], string> = {
  queued: 'En attente d’un autre téléchargement',
  relief: 'Relief IGN',
  photos: 'Photos IGN',
  done: 'Terminé',
  failed: 'Échec',
}

// The download's line: its stage and tiles on a hairline while it runs, why it failed, else `idle`
export function AreaStatus({
  progress,
  idle,
}: {
  readonly progress: Progress | null
  readonly idle: string
}) {
  if (progress?.phase === 'failed') {
    return (
      <p className="note" role="alert">
        Le téléchargement a échoué ({progress.error ?? 'sans raison donnée'}) : réessaie.
      </p>
    )
  }
  if (progress === null || !RUNNING.has(progress.phase)) return <p className="note muted">{idle}</p>
  const share = progress.total === 0 ? 0 : progress.done / progress.total
  return (
    <>
      <p className="note" aria-live="polite">
        {STAGES[progress.phase]}
        {progress.total === 0 ? '…' : ` · ${fmt(progress.done)} / ${fmt(progress.total)} tuiles`}
      </p>
      <div className="race-area-bar" aria-hidden="true">
        <i style={{ width: `${Math.round(share * 100)}%` }} />
      </div>
    </>
  )
}
