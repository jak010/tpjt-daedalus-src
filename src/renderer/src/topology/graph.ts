import type { Color, EdgeStyle, HostGroup, HostView, ShapeIcon, TopoEdge, TopoNode, Topology } from '../../../shared/types'

/** React Flow가 덧붙이는 실행 중 상태를 포함한 노드/연결선 */
export type FlowNode = TopoNode & { selected?: boolean; measured?: { width?: number; height?: number } }
export type FlowEdge = TopoEdge & { selected?: boolean }
type Point = { x: number; y: number }
type Rect = Point & { width: number; height: number }

export const HOST_SIZE = { width: 200, height: 60 }
const PAD = 24
const HEADER = 40
const GAP = 24

export const DEFAULT_EDGE: EdgeStyle = { label: '', line: 'solid', arrow: 'none', path: 'curve', color: 'slate' }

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

function isInside(nodes: FlowNode[], id: string, ancestor: string): boolean {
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

export function dropTarget(nodes: FlowNode[], draggedIds: string[], id: string): string | undefined {
  const n = nodes.find((x) => x.id === id)
  return n && groupAt(nodes, centerOf(rectOf(nodes, n)), draggedIds)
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
  const node = hostNode(host, { x: position.x - HOST_SIZE.width / 2, y: position.y - HOST_SIZE.height / 2 }, parentId)
  return sortByDepth([...deselect(nodes), { ...node, selected: true }])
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
  const size = icon === 'note' ? { width: 180, height: 90 } : { width: 150, height: 52 }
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
 * 연관 토폴로지에서 묶은 상자별로 호스트를 나눈다. 여러 겹이면 가장 안쪽 상자를 따르고,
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

/** 저장할 필드만 남긴다(선택, 측정값 등 실행 중 상태 제거). */
export function toDocument(nodes: FlowNode[], edges: FlowEdge[]): { nodes: TopoNode[]; edges: TopoEdge[] } {
  return {
    nodes: nodes.map(({ id, type, position, width, height, parentId, data }) => ({ id, type, position, width, height, parentId, data }) as TopoNode),
    edges: edges.map(({ id, source, target, sourceHandle, targetHandle, data }) => ({ id, source, target, sourceHandle, targetHandle, data }))
  }
}
