import { useEffect, useRef, useState } from 'react'

import { MOVES, type MoveId } from '#src/strength/moves.ts'

import { show } from './move-3d-engine.ts'

// A drawn move as a 3D mannequin (move-3d-engine.ts), in its own chunk with three.js: moving, or
// still (a list's thumbnail, or when the visitor asks for less motion)
export default function Move3D({
  id,
  label,
  still = false,
}: {
  readonly id: MoveId
  readonly label: string
  readonly still?: boolean
}) {
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const list = matchMedia('(prefers-reduced-motion: reduce)')
    setReduced(list.matches)
    const change = () => setReduced(list.matches)
    list.addEventListener('change', change)
    return () => list.removeEventListener('change', change)
  }, [])
  useEffect(() => {
    if (canvas.current === null) return
    return show(canvas.current, MOVES[id], still || reduced)
  }, [id, still, reduced])
  return <canvas ref={canvas} className="move3d" role="img" aria-label={`Animation : ${label}`} />
}
