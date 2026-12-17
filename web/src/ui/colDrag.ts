// Set while a column edge is being dragged. Work that would run on every frame of the drag
// (re-measuring the diff ruler, re-fitting repository row buttons) waits for the drag to end.
const ends = new Set<() => void>()

export const colDrag = { active: false }

export function onColDragEnd(cb: () => void) {
  ends.add(cb)
  return () => ends.delete(cb)
}

export function startColDrag() { colDrag.active = true }

export function endColDrag() {
  colDrag.active = false
  for (const cb of ends) cb()
}
