/** 터미널 탭의 분할 배치. 잎은 화면(pane)의 id이고, row는 좌우로, col은 위아래로 나눈다. */
export type Layout = string | Split
export interface Split {
  id: string
  dir: 'row' | 'col'
  /** a가 차지하는 비율 */
  ratio: number
  a: Layout
  b: Layout
}
/** 탭 전체를 1로 본 위치와 크기 */
export interface Rect { x: number; y: number; w: number; h: number }

export const paneIds = (l: Layout): string[] => (typeof l === 'string' ? [l] : [...paneIds(l.a), ...paneIds(l.b)])

export function splitPane(l: Layout, target: string, dir: Split['dir'], added: string, id: string): Layout {
  if (typeof l === 'string') return l === target ? { id, dir, ratio: 0.5, a: l, b: added } : l
  return { ...l, a: splitPane(l.a, target, dir, added, id), b: splitPane(l.b, target, dir, added, id) }
}

/** 화면을 빼고 남은 쪽이 그 자리를 채운다. 마지막 화면이었으면 null */
export function removePane(l: Layout, target: string): Layout | null {
  if (typeof l === 'string') return l === target ? null : l
  const a = removePane(l.a, target)
  const b = removePane(l.b, target)
  return a && b ? { ...l, a, b } : (a ?? b)
}

export function setRatio(l: Layout, id: string, ratio: number): Layout {
  if (typeof l === 'string') return l
  if (l.id === id) return { ...l, ratio: Math.min(0.9, Math.max(0.1, ratio)) }
  return { ...l, a: setRatio(l.a, id, ratio), b: setRatio(l.b, id, ratio) }
}

export function arrange(l: Layout, rect: Rect = { x: 0, y: 0, w: 1, h: 1 }): { panes: Map<string, Rect>; splits: { split: Split; rect: Rect }[] } {
  if (typeof l === 'string') return { panes: new Map([[l, rect]]), splits: [] }
  const { x, y, w, h } = rect
  const first = l.dir === 'row' ? { x, y, w: w * l.ratio, h } : { x, y, w, h: h * l.ratio }
  const second = l.dir === 'row' ? { x: x + first.w, y, w: w - first.w, h } : { x, y: y + first.h, w, h: h - first.h }
  const a = arrange(l.a, first)
  const b = arrange(l.b, second)
  return { panes: new Map([...a.panes, ...b.panes]), splits: [{ split: l, rect }, ...a.splits, ...b.splits] }
}
