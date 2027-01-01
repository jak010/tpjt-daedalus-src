import { hostAddress, osOf, type Color, type EdgeStyle, type HostGroup, type HostView, type ShapeIcon, type TopoEdge, type TopoNode, type Topology } from '../../../shared/types'

/** React Flow가 덧붙이는 실행 중 상태를 포함한 노드/연결선 */
export type FlowNode = TopoNode & { selected?: boolean; measured?: { width?: number; height?: number }; dragging?: boolean; resizing?: boolean }
export type FlowEdge = TopoEdge & { selected?: boolean }
export type Point = { x: number; y: number }
export type Rect = Point & { width: number; height: number }

/** 호스트 카드의 폭과 가장 낮은 높이. 일반적인 IPv4 접속 정보가 한 줄에 들어가는 폭이다. */
export const HOST_SIZE = { width: 240, height: 60 }
/** 카드에서 글자가 들어가는 폭. 아이콘과 여백을 뺀 값이다. */
const ROOM = HOST_SIZE.width - 55
type Card = Pick<HostView, 'label' | 'username' | 'address' | 'port' | 'os' | 'osDetected' | 'memo'>

/** 폭에 맞춰 나눈 줄. 되도록 공백이나 - . _ @ 뒤에서 나누고, 그래도 길면 글자 사이를 나눈다. */
function wrap(text: string, room: number, widthOf: (char: string) => number): string[] {
  const measure = (part: string): number => [...part].reduce((sum, c) => sum + widthOf(c), 0)
  const lines = ['']
  for (const part of text.match(/[^\s\-._@]*[\s\-._@]|[^\s\-._@]+/g) ?? []) {
    if (lines.at(-1) && measure(lines.at(-1)! + part.trimEnd()) > room) lines.push('')
    for (const c of part) {
      if (c.trim() && measure(lines.at(-1)! + c) > room) lines.push('')
      lines[lines.length - 1] += c
    }
  }
  return lines.map((line) => line.trim())
}
/** 이름(굵은 13px)의 줄. 오른쪽 상태 점의 자리를 빼고, 글자 폭은 넉넉히 어림한다. */
export const labelLines = (label: string): string[] =>
  wrap(label.trim(), ROOM - 16, (c) => (c > '\u10ff' ? 13 : /[mwMW@%]/.test(c) ? 12.5 : /[A-Z]/.test(c) ? 10 : /[ijlrtfI\s.,:;|!'()[\]\-]/.test(c) ? 6 : 8.3))
/** 접속 정보(고정폭 글꼴)의 줄. 한 줄에 안 들어가면 @ 뒤에서 먼저 나눈다. */
export const addressLines = (h: Pick<HostView, 'username' | 'address' | 'port'>): string[] => {
  const text = hostAddress(h)
  const fit = (part: string): string[] => wrap(part, ROOM, () => 6.95)
  return fit(text).length === 1 ? [text] : [...fit(`${h.username}@`), ...fit(text.slice(h.username.length + 1))]
}

/** 카드에 보여주는 메모의 최대 줄 수. 더 길면 줄이고 툴팁과 속성 창에서 보게 한다. */
const MAX_MEMO = 8
/** OS와 메모(11px)의 폭. 글꼴을 재지 않고 넉넉히 어림한다. */
const textWidth = (text: string): number => [...text].reduce((sum, c) => sum + (c.length > 1 ? 15 : c > '\u10ff' ? 11 : 7), 0)
/** OS나 메모가 카드 안에서 차지하는 줄 수. 한글은 글자마다, 나머지는 낱말마다 줄을 바꾼다. */
function linesIn(text: string | undefined): number {
  if (!text?.trim()) return 0
  const room = ROOM
  let lines = 0
  for (const paragraph of text.trim().split('\n')) {
    let used = 0
    lines++
    for (const part of paragraph.match(/\s+|[^\s\u{1100}-\u{10ffff}]+|./gu) ?? []) {
      const width = textWidth(part)
      if (used + width <= room) used += width
      else if (!part.trim()) used = room // 줄 끝의 공백은 다음 줄로 넘어가지 않는다.
      else {
        // 한 줄보다 긴 낱말은 새 줄에서 시작해 중간에 나뉜다.
        lines += (used ? 1 : 0) + Math.ceil(width / room) - 1
        used = width % room || room
      }
    }
  }
  return lines
}
export const memoLines = (h: Pick<HostView, 'memo'>): number => Math.min(MAX_MEMO, linesIn(h.memo))
/** 이름, 주소, OS, 메모가 모두 들어가는 카드 높이. 줄 높이와 간격은 styles.css의 .node-text와 같다. */
const hostHeight = (h: Card): number => {
  const [label, address, os, memo] = [labelLines(h.label).length, addressLines(h).length, linesIn(osOf(h)), memoLines(h)]
  return Math.max(HOST_SIZE.height, Math.ceil((9 + label * 17 + 3 + address * 13 + (os ? 3 + os * 14 : 0) + (memo ? 3 + memo * 14 : 0)) / 20) * 20)
}
const hostSize = (h: Card): { width: number; height: number } => ({ width: HOST_SIZE.width, height: hostHeight(h) })
// 격자(10, 20px)의 배수로 두어, 상자를 옮겨도 안의 호스트가 격자에서 어긋나지 않게 한다.
const PAD = 20
const HEADER = 40
const GAP = 20

export const DEFAULT_EDGE: EdgeStyle = { label: '', line: 'solid', arrow: 'none', path: 'straight', color: 'slate' }

const newId = (): string => crypto.randomUUID()
/** 노드 배열은 바꾸지 않고 새로 만들어 쓰므로, 배열마다 한 번만 색인한다. */
const indexes = new WeakMap<FlowNode[], Map<string, FlowNode>>()
const index = (nodes: FlowNode[]): Map<string, FlowNode> => {
  let map = indexes.get(nodes)
  if (!map) indexes.set(nodes, (map = new Map(nodes.map((n) => [n.id, n]))))
  return map
}

export const sizeOf = (n: FlowNode): { width: number; height: number } => ({
  width: n.width ?? n.measured?.width ?? HOST_SIZE.width,
  height: n.height ?? n.measured?.height ?? HOST_SIZE.height
})

export function absolute(nodes: FlowNode[], id: string): Point {
  const byId = index(nodes)
  const p = { x: 0, y: 0 }
  for (let n = byId.get(id); n; n = n.parentId ? byId.get(n.parentId) : undefined) {
    p.x += n.position.x
    p.y += n.position.y
  }
  return p
}

const rectOf = (nodes: FlowNode[], n: FlowNode): Rect => ({ ...absolute(nodes, n.id), ...sizeOf(n) })

export function isInside(nodes: FlowNode[], id: string, ancestor: string): boolean {
  const byId = index(nodes)
  for (let n = byId.get(id); n; n = n.parentId ? byId.get(n.parentId) : undefined) if (n.id === ancestor) return true
  return false
}

function depth(byId: Map<string, FlowNode>, n: FlowNode): number {
  let d = 0
  for (let p = n.parentId; p; p = byId.get(p)?.parentId) d++
  return d
}

/** 바깥 그룹이 안쪽 항목보다 먼저 오도록 정렬한다. */
export function sortByDepth(nodes: FlowNode[]): FlowNode[] {
  const byId = index(nodes)
  return nodes
    .map((n, i) => ({ n, i, d: depth(byId, n), g: n.type === 'group' ? 0 : 1 }))
    .sort((a, b) => a.d - b.d || a.g - b.g || a.i - b.i)
    .map((x) => x.n)
}

/** 해당 지점을 포함하는 가장 안쪽 그룹. exclude와 그 하위 그룹은 후보에서 뺀다. */
export function groupAt(nodes: FlowNode[], point: Point, exclude: string[] = []): string | undefined {
  const byId = index(nodes)
  let best: { id: string; d: number } | undefined
  for (const n of nodes) {
    if (n.type !== 'group' || exclude.some((id) => isInside(nodes, n.id, id))) continue
    const r = rectOf(nodes, n)
    if (point.x < r.x || point.y < r.y || point.x > r.x + r.width || point.y > r.y + r.height) continue
    const d = depth(byId, n)
    if (!best || d >= best.d) best = { id: n.id, d }
  }
  return best?.id
}

/** 화면 위치를 그대로 둔 채 부모만 바꾼다. */
function withParent(nodes: FlowNode[], n: FlowNode, parentId: string | undefined): FlowNode {
  const at = absolute(nodes, n.id)
  const origin = parentId ? absolute(nodes, parentId) : { x: 0, y: 0 }
  return { ...n, parentId, position: { x: at.x - origin.x, y: at.y - origin.y } }
}

const centerOf = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })

/** 중심이 상자 밖이어도 이만큼 걸치면 넣으려는 것으로 본다. */
const JOIN = 0.3
/** 놓으면 들어갈 상자. 원래 있던 상자는 중심이 벗어나면 꺼낸 것으로 본다. */
export function dropTarget(nodes: FlowNode[], draggedIds: string[], id: string): string | undefined {
  const n = index(nodes).get(id)
  if (!n) return undefined
  const r = rectOf(nodes, n)
  const inside = groupAt(nodes, centerOf(r), draggedIds)
  if (inside || n.type === 'group') return inside
  let best: { id: string; share: number } | undefined
  for (const box of nodes) {
    if (box.type !== 'group' || box.id === n.parentId || draggedIds.some((d) => isInside(nodes, box.id, d))) continue
    const o = rectOf(nodes, box)
    const w = Math.min(r.x + r.width, o.x + o.width) - Math.max(r.x, o.x)
    const h = Math.min(r.y + r.height, o.y + o.height) - Math.max(r.y, o.y)
    const share = w > 0 && h > 0 ? (w * h) / (r.width * r.height) : 0
    // 겹친 상자는 바깥이 먼저 나오므로, 같은 넓이면 안쪽을 고른다.
    if (share >= JOIN && share >= (best?.share ?? 0)) best = { id: box.id, share }
  }
  return best?.id
}

/** 고른 항목이 다 들어가도록 담고 있는 상자를 키운다. 다른 항목의 화면 위치는 그대로다. */
export function growAround(nodes: FlowNode[], ids: string[]): FlowNode[] {
  let next = nodes
  for (const id of ids) {
    let child = index(next).get(id)
    while (child?.parentId) {
      const box: FlowNode = index(next).get(child.parentId)!
      const { width, height } = sizeOf(box)
      const size = sizeOf(child)
      const left = Math.max(0, PAD - child.position.x)
      const top = Math.max(0, HEADER - child.position.y)
      const grown: FlowNode = {
        ...box,
        position: { x: box.position.x - left, y: box.position.y - top },
        width: Math.max(width, child.position.x + size.width + PAD) + left,
        height: Math.max(height, child.position.y + size.height + PAD) + top
      }
      if (left || top || grown.width !== width || grown.height !== height) {
        next = next.map((n) =>
          n.id === box.id ? grown : n.parentId === box.id ? { ...n, position: { x: n.position.x + left, y: n.position.y + top } } : n)
      }
      child = index(next).get(box.id)
    }
  }
  return next
}

/** 끌어다 놓은 노드들을 놓인 자리의 그룹에 넣거나, 그룹 밖이면 꺼낸다. */
export function reparent(nodes: FlowNode[], draggedIds: string[]): FlowNode[] {
  const dragged = new Set(draggedIds)
  let changed = false
  const next = nodes.map((n) => {
    // 부모와 함께 움직인 노드는 소속을 유지한다.
    if (!dragged.has(n.id) || (n.parentId && draggedIds.some((id) => id !== n.id && isInside(nodes, n.id, id)))) return n
    const target = dropTarget(nodes, draggedIds, n.id)
    if (target === n.parentId) return n
    changed = true
    return withParent(nodes, n, target)
  })
  return changed ? sortByDepth(next) : nodes
}

/** 선택에 부모와 자식이 함께 있으면 부모만 남긴다. */
const topLevel = (nodes: FlowNode[], ids: string[]): FlowNode[] =>
  nodes.filter((n) => ids.includes(n.id) && !ids.some((id) => id !== n.id && isInside(nodes, n.id, id)))

export function groupNodes(nodes: FlowNode[], ids: string[], color: Color = 'blue', label = '새 그룹'): FlowNode[] {
  const members = topLevel(nodes, ids)
  if (!members.length) return nodes
  const parentId = members.every((m) => m.parentId === members[0].parentId) ? members[0].parentId : undefined
  const rects = members.map((m) => rectOf(nodes, m))
  const x = Math.min(...rects.map((r) => r.x)) - PAD
  const y = Math.min(...rects.map((r) => r.y)) - HEADER
  const origin = parentId ? absolute(nodes, parentId) : { x: 0, y: 0 }
  const group: FlowNode = {
    id: newId(),
    type: 'group',
    position: { x: x - origin.x, y: y - origin.y },
    parentId,
    width: Math.max(...rects.map((r) => r.x + r.width)) + PAD - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) + PAD - y,
    data: { label, color },
    selected: true
  }
  const memberIds = new Set(members.map((m) => m.id))
  const all = [group, ...nodes]
  return sortByDepth(
    all.map((n) => (n === group ? n : memberIds.has(n.id) ? { ...withParent(all, n, group.id), selected: false } : { ...n, selected: false }))
  )
}

export function ungroup(nodes: FlowNode[], groupId: string): FlowNode[] {
  const group = nodes.find((n) => n.id === groupId && n.type === 'group')
  if (!group) return nodes
  return sortByDepth(
    nodes.flatMap((n) => (n.id === groupId ? [] : n.parentId === groupId ? [{ ...withParent(nodes, n, group.parentId), selected: true }] : [n]))
  )
}

/** 고른 항목의 왼쪽 위를 격자에 맞춘다. 상자를 옮기면 안의 항목도 함께 움직이고, 상자 크기는 격자에 맞게 키운다. */
export function snapNodes(nodes: FlowNode[], ids: Set<string>, grid: number): FlowNode[] {
  const placed = new Map<string, Point>()
  const round = (v: number): number => Math.round(v / grid) * grid
  const next = new Map<string, FlowNode>()
  for (const n of sortByDepth(nodes)) {
    const origin = (n.parentId && placed.get(n.parentId)) || { x: 0, y: 0 }
    let at = { x: origin.x + n.position.x, y: origin.y + n.position.y }
    if (ids.has(n.id)) {
      at = { x: round(at.x), y: round(at.y) }
      const { width, height } = sizeOf(n)
      const size = n.type === 'group' ? { width: Math.ceil(width / grid) * grid, height: Math.ceil(height / grid) * grid } : {}
      next.set(n.id, { ...n, ...size, position: { x: at.x - origin.x, y: at.y - origin.y } })
    }
    placed.set(n.id, at)
  }
  return nodes.map((n) => next.get(n.id) ?? n)
}

/** 항목과 이웃 사이의 빈 간격. 선은 (x, y)에서 시작해 가로나 세로로 size만큼 이어진다. */
export interface Gap extends Point {
  dir: 'row' | 'col'
  size: number
  /** 반대쪽 간격과 같다 */
  even: boolean
}
const FAR = 600
/** 상하좌우로 가장 가까운 이웃까지의 간격. 마주 보는 이웃만 센다. */
export function gapsAround(nodes: FlowNode[], id: string): Gap[] {
  const self = index(nodes).get(id)
  if (!self) return []
  const r = rectOf(nodes, self)
  const [right, bottom] = [r.x + r.width, r.y + r.height]
  const best: Partial<Record<'left' | 'right' | 'up' | 'down', Gap>> = {}
  const offer = (side: keyof typeof best, gap: Gap): void => {
    if (gap.size > 0 && gap.size <= FAR && gap.size < (best[side]?.size ?? Infinity)) best[side] = gap
  }
  for (const n of nodes) {
    if (isInside(nodes, n.id, id) || isInside(nodes, id, n.id)) continue
    const o = rectOf(nodes, n)
    const [oRight, oBottom] = [o.x + o.width, o.y + o.height]
    const [top, low] = [Math.max(r.y, o.y), Math.min(bottom, oBottom)]
    if (top < low) {
      offer('left', { dir: 'row', x: oRight, y: (top + low) / 2, size: r.x - oRight, even: false })
      offer('right', { dir: 'row', x: right, y: (top + low) / 2, size: o.x - right, even: false })
    }
    const [from, to] = [Math.max(r.x, o.x), Math.min(right, oRight)]
    if (from < to) {
      offer('up', { dir: 'col', x: (from + to) / 2, y: oBottom, size: r.y - oBottom, even: false })
      offer('down', { dir: 'col', x: (from + to) / 2, y: bottom, size: o.y - bottom, even: false })
    }
  }
  const same = (a?: Gap, b?: Gap): boolean => !!a && !!b && Math.round(a.size) === Math.round(b.size)
  const [h, v] = [same(best.left, best.right), same(best.up, best.down)]
  return [best.left, best.right, best.up, best.down].flatMap((g) => (g ? [{ ...g, even: g.dir === 'row' ? h : v }] : []))
}

type HostFlowNode = Extract<FlowNode, { type: 'host' }>
/**
 * 상자에 실제로 묶인 호스트(안쪽 상자 포함)와, 상자 위에 보이지만 묶이지 않은 호스트.
 * 묶을 때 고르지 않은 호스트가 사이에 끼어 있거나 상자를 키우면 둘이 달라진다.
 */
export function groupHosts(nodes: FlowNode[], groupId: string): { members: HostFlowNode[]; loose: HostFlowNode[] } {
  const members: HostFlowNode[] = []
  const loose: HostFlowNode[] = []
  for (const n of nodes) {
    if (n.type !== 'host') continue
    if (isInside(nodes, n.id, groupId)) members.push(n)
    else if (groupAt(nodes, centerOf(rectOf(nodes, n))) === groupId) loose.push(n)
  }
  return { members, loose }
}
/** 자리는 그대로 두고 상자에 넣는다. */
export function adopt(nodes: FlowNode[], groupId: string, ids: string[]): FlowNode[] {
  return sortByDepth(nodes.map((n) => (ids.includes(n.id) ? withParent(nodes, n, groupId) : n)))
}

const place = (nodes: FlowNode[], at: Point): { position: Point; parentId?: string } => {
  const parentId = groupAt(nodes, at)
  const origin = parentId ? absolute(nodes, parentId) : { x: 0, y: 0 }
  return { position: { x: at.x - origin.x, y: at.y - origin.y }, parentId }
}
const deselect = (nodes: FlowNode[]): FlowNode[] => nodes.map((n) => (n.selected ? { ...n, selected: false } : n))

const hostNode = (host: HostView, position: Point, parentId?: string): FlowNode => ({
  id: newId(), type: 'host', position, parentId, ...HOST_SIZE, data: { hostId: host.id, label: host.label }
})

/** 놓은 지점이 노드의 중앙이 되도록 호스트를 추가한다. */
export function addHost(nodes: FlowNode[], host: HostView, at: Point): FlowNode[] {
  const { position, parentId } = place(nodes, at)
  const size = hostSize(host)
  const node = hostNode(host, { x: position.x - size.width / 2, y: position.y - size.height / 2 }, parentId)
  return sortByDepth([...deselect(nodes), { ...node, ...size, selected: true }])
}

/** 상자의 빈자리에 호스트를 추가한다. 자리가 없으면 상자를 아래로 키운다. */
export function addHostInto(nodes: FlowNode[], boxId: string, host: HostView): FlowNode[] {
  if (!index(nodes).has(boxId)) return nodes
  const size = hostSize(host)
  const node = { ...hostNode(host, freeSlot(nodes, boxId, size), boxId), ...size, selected: true }
  return growAround(sortByDepth([...deselect(nodes), node]), [node.id])
}

const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const localRect = (n: FlowNode): Rect => ({ ...n.position, ...sizeOf(n) })
/** 상자 안에서 다른 항목과 겹치지 않는 첫 자리 */
function freeSlot(nodes: FlowNode[], boxId: string, size: { width: number; height: number }, exceptId?: string): Point {
  const box = index(nodes).get(boxId)!
  const taken = nodes.filter((n) => n.parentId === boxId && n.id !== exceptId).map(localRect)
  const cols = Math.max(1, Math.floor((sizeOf(box).width - PAD * 2 + GAP) / (HOST_SIZE.width + GAP)))
  for (let i = 0; ; i++) {
    const at = { x: PAD + (i % cols) * (HOST_SIZE.width + GAP), y: HEADER + Math.floor(i / cols) * (HOST_SIZE.height + GAP) }
    const fits = i % cols === 0 || at.x + size.width <= sizeOf(box).width - PAD
    if (fits && !taken.some((t) => overlaps({ ...at, ...size }, t))) return at
  }
}
/**
 * 호스트 카드의 폭을 모두 같게 하고, 높이를 안에 든 글자에 맞춘다. 달라진 만큼 오른쪽과 아래 항목을 옮기고
 * 상자 크기도 맞춰, 줄과 열의 간격을 그대로 지킨다. 바뀐 것이 없으면 받은 배열을 그대로 돌려준다.
 */
export const fitHosts = (nodes: FlowNode[], hosts: (Card & { id: string })[]): FlowNode[] => {
  const byHost = new Map(hosts.map((h) => [h.id, h]))
  return fitAxis(fitAxis(nodes, byHost, 'x', 'width', () => HOST_SIZE.width, 160), byHost, 'y', 'height', hostHeight, 100)
}
function fitAxis(nodes: FlowNode[], byHost: Map<string, Card>, axis: 'x' | 'y', side: 'width' | 'height', want: (h: Card) => number, minBox: number): FlowNode[] {
  const size = new Map<string, number>()
  for (const n of nodes) {
    const host = n.type === 'host' ? byHost.get(n.data.hostId) : undefined
    if (host && want(host) !== sizeOf(n)[side]) size.set(n.id, want(host))
  }
  if (!size.size) return nodes
  const inside = new Map<string | undefined, FlowNode[]>()
  for (const n of nodes) inside.set(n.parentId, [...(inside.get(n.parentId) ?? []), n])
  const moved = new Map<string, number>()
  const endOf = (n: FlowNode): number => n.position[axis] + sizeOf(n)[side]
  const settle = (parentId?: string): void => {
    const items = inside.get(parentId) ?? []
    for (const n of items) if (n.type === 'group') settle(n.id) // 안쪽 상자의 크기부터 정한다.
    const newEnd = (n: FlowNode): number => (moved.get(n.id) ?? n.position[axis]) + (size.get(n.id) ?? sizeOf(n)[side])
    const byEnd = [...items].sort((a, b) => endOf(a) - endOf(b))
    let [passed, before, after] = [0, -Infinity, -Infinity]
    for (const n of [...items].sort((a, b) => a.position[axis] - b.position[axis])) {
      // 앞선 항목들 가운데 가장 먼 끝이 움직인 만큼 함께 옮긴다. 크기가 다시 줄면 그만큼 돌아온다.
      for (; passed < byEnd.length && endOf(byEnd[passed]) <= n.position[axis]; passed++) {
        before = endOf(byEnd[passed])
        after = Math.max(after, newEnd(byEnd[passed]))
      }
      if (passed && after !== before) moved.set(n.id, n.position[axis] + after - before)
    }
    const box = parentId ? index(nodes).get(parentId) : undefined
    const grown = items.length ? Math.max(...items.map(newEnd)) - Math.max(...items.map(endOf)) : 0
    if (box && grown) size.set(box.id, Math.max(minBox, sizeOf(box)[side] + grown))
  }
  settle()
  return nodes.map((n) => (size.has(n.id) || moved.has(n.id)
    ? { ...n, [side]: size.get(n.id) ?? n[side], position: { ...n.position, [axis]: moved.get(n.id) ?? n.position[axis] } } : n))
}

/** 방금 상자에 들어온 항목을 정리한다. 다른 항목을 가리는 호스트는 빈자리로 옮기고, 상자를 알맞게 키운다. */
export function settleIn(nodes: FlowNode[], ids: string[]): FlowNode[] {
  const next = ids.reduce((acc, id) => {
    const n = index(acc).get(id)
    if (n?.type !== 'host' || !n.parentId) return acc
    if (!acc.some((o) => o.id !== id && o.parentId === n.parentId && overlaps(localRect(o), localRect(n)))) return acc
    const position = freeSlot(acc, n.parentId, sizeOf(n), id)
    return acc.map((o) => (o.id === id ? { ...o, position } : o))
  }, nodes)
  return growAround(next, ids)
}

/** keep: 지금 놓인 줄을 따른다, row/col: 한 줄로, grid: 정사각형에 가깝게 */
export type ArrangeShape = 'keep' | 'row' | 'col' | 'grid'
/** auto는 지금 놓인 간격의 중간값을 쓴다. */
export type ArrangeGap = 'auto' | number
const CELL = 20
const ceilTo = (v: number): number => Math.ceil(v / CELL) * CELL

/** 높이가 비슷하거나, 조금 어긋났어도 나란히 놓인 항목끼리 한 줄로 보고 왼쪽부터 세운다. */
function rowsOf(items: FlowNode[]): FlowNode[][] {
  const middle = (n: FlowNode): number => n.position.y + sizeOf(n).height / 2
  const rows: FlowNode[][] = []
  for (const n of [...items].sort((a, b) => middle(a) - middle(b))) {
    const row = rows.at(-1)
    const bottom = row ? row[0].position.y + sizeOf(row[0]).height : 0
    const beside = (o: FlowNode): boolean => n.position.x >= o.position.x + sizeOf(o).width || o.position.x >= n.position.x + sizeOf(n).width
    if (row && (middle(n) < bottom || (n.position.y < bottom && row.every(beside)))) row.push(n)
    else rows.push([n])
  }
  return rows.map((row) => row.sort((a, b) => a.position.x - b.position.x))
}
function middleGap(gaps: number[]): number | undefined {
  const list = gaps.filter((g) => g > 0).sort((a, b) => a - b)
  if (!list.length) return undefined
  return Math.min(200, Math.max(GAP, Math.round(list[Math.floor((list.length - 1) / 2)] / CELL) * CELL))
}

function arrangeOne(nodes: FlowNode[], boxId: string, shape: ArrangeShape, gap: ArrangeGap): FlowNode[] {
  const items = nodes.filter((n) => n.parentId === boxId)
  if (!items.length) return nodes
  const now = rowsOf(items)
  const order = now.flat()
  const cut = (cols: number): FlowNode[][] => Array.from({ length: Math.ceil(order.length / cols) }, (_, i) => order.slice(i * cols, (i + 1) * cols))
  const rows = shape === 'keep' ? now : cut(shape === 'row' ? order.length : shape === 'col' ? 1 : Math.ceil(Math.sqrt(order.length)))

  // 칸 크기를 격자의 배수로 맞춰, 크기가 다른 도형이 섞여도 줄이 맞게 한다.
  const widthsOf = (list: FlowNode[][]): number[] => {
    const widths: number[] = []
    for (const row of list) row.forEach((n, c) => (widths[c] = Math.max(widths[c] ?? 0, ceilTo(sizeOf(n).width))))
    return widths
  }
  // 칸 크기를 기준으로 재야 여러 번 정렬해도 간격이 커지지 않는다.
  const spaces = (width: (n: FlowNode, c: number) => number): number[] =>
    now.flatMap((row) => row.slice(1).map((n, c) => n.position.x - row[c].position.x - width(row[c], c)))
  const cells = widthsOf(now)
  const across = middleGap(spaces((_, c) => cells[c])) ?? middleGap(spaces((n) => sizeOf(n).width))
  const down = middleGap(now.slice(1).map((row, i) =>
    Math.min(...row.map((n) => n.position.y)) - Math.max(...now[i].map((n) => n.position.y + ceilTo(sizeOf(n).height)))))
  const [gapX, gapY] = gap === 'auto' ? [across ?? down ?? GAP, down ?? across ?? GAP] : [gap, gap]

  const widths = widthsOf(rows)
  const at = new Map<string, Point>()
  let y = HEADER
  for (const row of rows) {
    let x = PAD
    row.forEach((n, c) => {
      at.set(n.id, { x, y })
      x += widths[c] + gapX
    })
    y += Math.max(...row.map((n) => ceilTo(sizeOf(n).height))) + gapY
  }
  const width = Math.max(160, PAD * 2 + widths.reduce((sum, w) => sum + w, 0) + gapX * (widths.length - 1))
  return nodes.map((n) =>
    n.id === boxId ? { ...n, width, height: Math.max(100, y - gapY + PAD) } : at.has(n.id) ? { ...n, position: at.get(n.id)! } : n)
}

/** 상자 안의 항목을 고른 간격으로 가지런히 놓고 상자 크기를 맞춘다. 안쪽 상자부터 정렬한다. */
export function arrange(nodes: FlowNode[], boxIds: string[], shape: ArrangeShape = 'keep', gap: ArrangeGap = 'auto'): FlowNode[] {
  const boxes = sortByDepth(nodes).filter((n) => n.type === 'group' && boxIds.some((id) => isInside(nodes, n.id, id))).reverse()
  const next = boxes.reduce((acc, box) => arrangeOne(acc, box.id, shape, gap), nodes)
  return growAround(next, boxIds)
}

/** 호스트 묶음을 격자로 배치한 그룹을 추가한다. */
export function addHostGroup(
  nodes: FlowNode[], hostGroup: Pick<HostGroup, 'name' | 'color'> & { id?: string }, hosts: HostView[], at: Point
): FlowNode[] {
  const cols = Math.max(1, Math.ceil(Math.sqrt(hosts.length)))
  const rows = Math.max(1, Math.ceil(hosts.length / cols))
  const { position, parentId } = place(nodes, at)
  const group: FlowNode = {
    id: newId(),
    type: 'group',
    position,
    parentId,
    width: PAD * 2 + cols * HOST_SIZE.width + (cols - 1) * GAP,
    height: HEADER + PAD + rows * HOST_SIZE.height + (rows - 1) * GAP,
    data: { label: hostGroup.name, color: hostGroup.color, hostGroupId: hostGroup.id },
    selected: true
  }
  const members = hosts.map((h, i) =>
    hostNode(h, {
      x: PAD + (i % cols) * (HOST_SIZE.width + GAP),
      y: HEADER + Math.floor(i / cols) * (HOST_SIZE.height + GAP)
    }, group.id)
  )
  return sortByDepth([...deselect(nodes), group, ...members])
}

/** 그림에 있는 그룹 상자를 아래로 늘려 호스트를 채운다. 상자가 없으면 그림 오른쪽에 새로 만든다. */
export function addMissingHosts(nodes: FlowNode[], hostGroup: HostGroup, hosts: HostView[]): FlowNode[] {
  const box = nodes.find((n) => n.type === 'group' && n.data.hostGroupId === hostGroup.id)
  if (!box) {
    const rects = nodes.map((n) => rectOf(nodes, n))
    const x = rects.length ? Math.max(...rects.map((r) => r.x + r.width)) + 80 : 0
    const y = rects.length ? Math.min(...rects.map((r) => r.y)) : 0
    return addHostGroup(nodes, hostGroup, hosts, { x, y })
  }
  const { width, height } = sizeOf(box)
  const inside = nodes.filter((n) => n.parentId === box.id)
  const top = Math.max(HEADER - GAP, ...inside.map((n) => n.position.y + sizeOf(n).height)) + GAP
  const cols = Math.max(1, Math.floor((width - PAD * 2 + GAP) / (HOST_SIZE.width + GAP)))
  const added = hosts.map((h, i) => ({
    ...hostNode(h, { x: PAD + (i % cols) * (HOST_SIZE.width + GAP), y: top + Math.floor(i / cols) * (HOST_SIZE.height + GAP) }, box.id),
    selected: true
  }))
  const bottom = Math.max(...added.map((n) => n.position.y)) + HOST_SIZE.height + PAD
  const grown = deselect(nodes).map((n) => (n.id === box.id ? { ...n, height: Math.max(height, bottom) } : n))
  return sortByDepth([...grown, ...added])
}

/**
 * 그룹들로 새 그림을 만든다. withJumps면 점프 호스트 관계를 선으로 잇고,
 * 그룹 밖의 점프 호스트도 왼쪽에 함께 놓는다.
 */
export function buildFromGroups(
  groups: HostGroup[], hosts: HostView[], withJumps: boolean
): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const LINK = 110 // 선과 화살표가 보이도록 단계 사이에 두는 간격
  const byId = new Map(hosts.map((h) => [h.id, h]))
  const names = new Set(groups.map((g) => g.name))
  const nodes: FlowNode[] = []
  /** 같은 범위 안에서 몇 번째로 거치는 호스트인지 */
  const step = (h: HostView, inScope: (x: HostView) => boolean): number => {
    let n = 0
    for (let j = byId.get(h.jumpHostId ?? ''); j; j = byId.get(j.jumpHostId ?? '')) if (inScope(j)) n++
    return n
  }
  const columns = (list: HostView[], inScope: (x: HostView) => boolean): HostView[][] => {
    const cols: HostView[][] = []
    for (const h of list) (cols[step(h, inScope)] ??= []).push(h)
    return cols.filter(Boolean)
  }

  let x = 0
  if (withJumps) {
    const outside = new Set<HostView>()
    for (const h of hosts) {
      if (!h.group || !names.has(h.group)) continue
      for (let j = byId.get(h.jumpHostId ?? ''); j; j = byId.get(j.jumpHostId ?? '')) if (!j.group || !names.has(j.group)) outside.add(j)
    }
    for (const col of columns([...outside], (h) => outside.has(h))) {
      col.forEach((h, i) => nodes.push(hostNode(h, { x, y: HEADER + i * (HOST_SIZE.height + GAP) })))
      x += HOST_SIZE.width + LINK
    }
  }
  for (const g of groups) {
    const members = hosts.filter((h) => h.group === g.name)
    const cols = withJumps ? columns(members, (h) => h.group === g.name) : []
    let made: FlowNode[]
    if (cols.length > 1) {
      const rows = Math.max(...cols.map((c) => c.length))
      const box: FlowNode = {
        id: newId(), type: 'group', position: { x, y: 0 },
        width: PAD * 2 + cols.length * HOST_SIZE.width + (cols.length - 1) * LINK,
        height: HEADER + PAD + rows * HOST_SIZE.height + (rows - 1) * GAP,
        data: { label: g.name, color: g.color, hostGroupId: g.id }
      }
      made = [box, ...cols.flatMap((col, c) => col.map((h, r) =>
        hostNode(h, { x: PAD + c * (HOST_SIZE.width + LINK), y: HEADER + r * (HOST_SIZE.height + GAP) }, box.id)))]
    } else made = deselect(addHostGroup([], g, members, { x, y: 0 }))
    nodes.push(...made)
    x += made[0].width! + LINK
  }

  const nodeOf = new Map(nodes.flatMap((n) => (n.type === 'host' ? [[n.data.hostId, n.id] as const] : [])))
  const edges = !withJumps ? [] : [...nodeOf].flatMap(([hostId, target]): FlowEdge[] => {
    const source = nodeOf.get(byId.get(hostId)?.jumpHostId ?? '')
    if (!source) return []
    return [{ id: newId(), source, target, sourceHandle: 'right', targetHandle: 'left', data: { ...DEFAULT_EDGE, arrow: 'end' } }]
  })
  return { nodes: sortByDepth(nodes), edges }
}

export function addShape(nodes: FlowNode[], icon: ShapeIcon, label: string, at: Point, color?: Color): FlowNode[] {
  const { position, parentId } = place(nodes, at)
  const size = icon === 'note' ? { width: 180, height: 100 } : { width: 160, height: 60 }
  return sortByDepth([
    ...deselect(nodes),
    {
      id: newId(), type: 'shape', parentId, ...size,
      position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
      data: { label, icon, color }, selected: true
    }
  ])
}

export interface Area {
  id: string
  label: string
  color?: Color
}
/**
 * 그룹의 호스트를 나눌 때 볼 그림의 순서. 연관 그룹으로 지정한 그림을 먼저 따르고,
 * 지정하지 않은 그림에서 묶은 것도 최근에 고친 순서로 반영한다.
 */
export const areaSources = (topologies: Topology[], groupId?: string): Topology[] => {
  const linked = (t: Topology): boolean => !!groupId && !!t.groupIds?.includes(groupId)
  return [...topologies.filter(linked), ...topologies.filter((t) => !linked(t)).sort((x, y) => y.updatedAt - x.updatedAt)]
}
/**
 * 토폴로지에서 묶은 상자별로 호스트를 나눈다. 여러 겹이면 가장 안쪽 상자를 따르고,
 * 여러 그림에 있으면 먼저 나온 그림을 따른다. 묶이지 않은 호스트는 area 없이 마지막에 둔다.
 */
export function byArea(hosts: HostView[], topologies: Topology[]): { area?: Area; hosts: HostView[] }[] {
  const areaOf = new Map<string, Area>()
  const areas: Area[] = []
  for (const t of topologies) {
    const byId = index(t.nodes)
    const made = new Map<string, Area>()
    for (const n of t.nodes) {
      if (n.type !== 'group') continue
      const path: string[] = []
      for (let p: TopoNode | undefined = n; p; p = p.parentId ? byId.get(p.parentId) : undefined) path.unshift(p.data.label)
      const area = { id: `${t.id}/${n.id}`, label: path.join(' › '), color: n.data.color }
      made.set(n.id, area)
      areas.push(area)
    }
    for (const n of t.nodes) {
      const area = n.type === 'host' && n.parentId ? made.get(n.parentId) : undefined
      if (n.type === 'host' && area && !areaOf.has(n.data.hostId)) areaOf.set(n.data.hostId, area)
    }
  }
  const rest = hosts.filter((h) => !areaOf.has(h.id))
  return [
    ...areas.map((area) => ({ area, hosts: hosts.filter((h) => areaOf.get(h.id) === area) })),
    { hosts: rest }
  ].filter((x) => x.hosts.length)
}

/** 묶음이 있는 그룹에서 어느 상자에도 들지 않은 호스트를 모으는 상자 */
export const UNASSIGNED: Area = { id: 'unassigned', label: '미지정', color: 'slate' }
/**
 * 그룹의 호스트를 묶음별로 나누고, 묶음이 하나라도 있으면 나머지는 '미지정'으로 묶는다.
 * 검색으로 일부만 보일 때도(shown) 그룹 전체(members)를 기준으로 판단한다.
 */
export function groupAreas(shown: HostView[], members: HostView[], topologies: Topology[], groupId?: string): { area?: Area; hosts: HostView[] }[] {
  const sources = areaSources(topologies, groupId)
  const sections = byArea(shown, sources)
  const divided = !!groupId && byArea(members, sources).some((s) => s.area)
  return divided ? sections.map((s) => (s.area ? s : { ...s, area: UNASSIGNED })) : sections
}

/** 저장할 필드만 남긴다(선택, 측정값 등 실행 중 상태 제거). */
export function toDocument(nodes: FlowNode[], edges: FlowEdge[]): { nodes: TopoNode[]; edges: TopoEdge[] } {
  return {
    nodes: nodes.map(({ id, type, position, width, height, parentId, data }) => ({ id, type, position, width, height, parentId, data }) as TopoNode),
    edges: edges.map(({ id, source, target, sourceHandle, targetHandle, data }) => ({ id, source, target, sourceHandle, targetHandle, data }))
  }
}
