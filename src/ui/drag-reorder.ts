// Only claim drags that started on a draggable row in this list. File drops
// must reach the tool's window handler, including on a nested button or image.
export function dragReorder(ul: HTMLUListElement, key: 'id' | 'page', move: (from: string, to: string) => void) {
  let dragging: string | undefined
  const cancel = () => { dragging = undefined }
  const row = (e: DragEvent) => {
    const li = (e.target as Element).closest('li')
    return li?.parentElement === ul && li.draggable ? li.dataset[key] : undefined
  }
  ul.addEventListener('dragstart', e => {
    dragging = row(e)
    if (dragging === undefined) { e.preventDefault(); return }
    e.dataTransfer?.setData('text/plain', dragging)
  })
  ul.addEventListener('dragend', cancel)
  for (const type of ['dragover', 'drop'] as const) {
    ul.addEventListener(type, e => {
      if (dragging === undefined) return
      if (e.dataTransfer?.types?.includes('Files')) { cancel(); return }
      const from = dragging, to = row(e)
      if (type === 'drop') cancel()
      if (to === undefined) return
      e.preventDefault()
      if (type === 'drop' && from !== to) move(from, to)
    })
  }
  return cancel
}
