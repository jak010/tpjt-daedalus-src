import { absolute, HOST_SIZE, isInside, sizeOf, type FlowEdge, type FlowNode, type Point, type Rect } from './graph'

export type Side = 'left' | 'right' | 'top' | 'bottom'
export interface End extends Point { side: Side }

/** 꺾이는 자리를 맞추는 간격. 화면의 격자선과 같다. */
const LANE = 20
/** 이만큼 어긋난 두 끝은 꺾지 않고 곧게 잇는다. */
const STRAIGHT = 6
/** 손잡이가 항목 밖으로 나온 만큼. 선은 여기서 시작한다. */
const HANDLE = 4.5
const snap = (v: number): number => Math.round(v / 10) * 10
const sideways = (side: Side): boolean => side === 'left' || side === 'right'
const flip = <T extends Point>(p: T): T => ({ ...p, x: p.y, y: p.x })
const TURNED = { left: 'top', top: 'left', right: 'bottom', bottom: 'right' } as const

/**
 * 직각으로만 꺾이는 선의 꼭짓점. bend는 꺾이는 자리로, 마주 보는 면이면 가운데에서, 같은 쪽 면이면 더 튀어나온 끝에서 잰 거리다.
 * 항목이 옮겨져 그 면끼리 이을 수 없으면 undefined.
 */
export function stepPoints(s: End, t: End, bend: number): Point[] | undefined {
  if (!sideways(s.side)) {
    return stepPoints(flip({ ...s, side: TURNED[s.side] }), flip({ ...t, side: TURNED[t.side] }), bend)?.map(flip)
  }
  const out = s.side === 'right' ? 1 : -1
  const [from, to] = [{ x: s.x, y: s.y }, { x: t.x, y: t.y }]
  if (!sideways(t.side)) {
    const enters = t.side === 'top' ? t.y - s.y : s.y - t.y
    return (t.x - s.x) * out > 0 && enters > 0 ? [from, { x: t.x, y: s.y }, to] : undefined
  }
  if (s.side === t.side) {
    const x = snap((out > 0 ? Math.max(s.x, t.x) : Math.min(s.x, t.x)) + bend * out)
    return (x - s.x) * out > 0 && (x - t.x) * out > 0 ? [from, { x, y: s.y }, { x, y: t.y }, to] : undefined
  }
  if ((t.x - s.x) * out <= 0) return undefined
  if (Math.abs(t.y - s.y) <= STRAIGHT) return [from, to]
  const x = snap((s.x + t.x) / 2 + bend)
  return (x - s.x) * out > 0 && (t.x - x) * out > 0 ? [from, { x, y: s.y }, { x, y: t.y }, to] : undefined
}

const lengthOf = (a: Point, b: Point): number => Math.abs(b.x - a.x) + Math.abs(b.y - a.y)
/** 설명은 가장 긴 구간의 가운데에 둔다. */
export function labelPoint(points: Point[]): Point {
  let best = 1
  for (let i = 2; i < points.length; i++) if (lengthOf(points[i - 1], points[i]) > lengthOf(points[best - 1], points[best])) best = i
  return { x: (points[best - 1].x + points[best].x) / 2, y: (points[best - 1].y + points[best].y) / 2 }
}
/** 모서리를 살짝 둥글린 SVG 경로 */
export function roundedPath(points: Point[], radius = 6): string {
  const toward = (a: Point, b: Point, d: number): string => {
    const k = d / (lengthOf(a, b) || 1)
    return `${a.x + (b.x - a.x) * k} ${a.y + (b.y - a.y) * k}`
  }
  const corners = points.slice(1, -1).map((p, i) => {
    const r = Math.min(radius, lengthOf(points[i], p) / 2, lengthOf(p, points[i + 2]) / 2)
    return `L ${toward(p, points[i], r)} Q ${p.x} ${p.y} ${toward(p, points[i + 2], r)}`
  })
  const end = points[points.length - 1]
  return [`M ${points[0].x} ${points[0].y}`, ...corners, `L ${end.x} ${end.y}`].join(' ')
}

const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, width: r.width + by * 2, height: r.height + by * 2 })
const touches = (a: Rect, b: Rect): boolean => a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
const span = (a: Point, b: Point): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) })
const flat = (leg: Rect): boolean => leg.width >= leg.height
/** 두 구간이 같은 줄 위에 포개지는지 */
const onTop = (p: Rect, q: Rect): boolean => {
  if (flat(p) !== flat(q)) return false
  return flat(p)
    ? Math.abs(p.y - q.y) < 8 && Math.min(p.x + p.width, q.x + q.width) - Math.max(p.x, q.x) > 8
    : Math.abs(p.x - q.x) < 8 && Math.min(p.y + p.height, q.y + q.height) - Math.max(p.y, q.y) > 8
}
const crosses = (p: Rect, q: Rect): boolean => flat(p) !== flat(q) && touches(p, q)

/** 좌우 연결점의 높이. 호스트는 높이가 달라도 윗줄을 맞추면 선이 곧도록 위에서 같은 거리에 둔다. styles.css의 .host-node와 같다. */
type Block = Rect & { port: number }
const endOf = (r: Block, side: Side): End => {
  if (side === 'left') return { side, x: r.x - HANDLE, y: r.y + r.port }
  if (side === 'right') return { side, x: r.x + r.width + HANDLE, y: r.y + r.port }
  if (side === 'top') return { side, x: r.x + r.width / 2, y: r.y - HANDLE }
  return { side, x: r.x + r.width / 2, y: r.y + r.height + HANDLE }
}
const SIDES: Side[] = ['right', 'left', 'bottom', 'top']
const OPPOSITE = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const

/** 이 두 면을 이을 때 꺾을 만한 자리들. 격자선 위만 고르고, 좁아서 없으면 가운데를 쓴다. */
function bendsFor(s: End, t: End): number[] {
  if (s.side !== t.side && t.side !== OPPOSITE[s.side]) return [0]
  const [a, b] = sideways(s.side) ? [s.x, t.x] : [s.y, t.y]
  if (s.side === t.side) {
    const out = s.side === 'right' || s.side === 'bottom' ? 1 : -1
    const edge = out > 0 ? Math.max(a, b) : Math.min(a, b)
    const first = out > 0 ? Math.ceil((edge + 15) / LANE) : Math.floor((edge - 15) / LANE)
    return Array.from({ length: 8 }, (_, i) => Math.abs((first + i * out) * LANE - edge))
  }
  const mid = (a + b) / 2
  const [low, high] = [Math.min(a, b) + 18, Math.max(a, b) - 18] // 화살표가 들어갈 자리를 남긴다.
  const lanes: number[] = []
  for (let v = Math.ceil(low / LANE) * LANE; v <= high; v += LANE) lanes.push(v - mid)
  return lanes.length ? lanes.sort((p, q) => Math.abs(p) - Math.abs(q)).slice(0, 12) : [0]
}

interface Option { source: Side; target: Side; bend: number; legs: Rect[]; bounds: Rect; label?: Rect; base: number }
const HIT = 3000 // 다른 항목을 가로지름
const REPEAT = 1500 // 같은 두 항목을 잇는 선과 포개짐
const MIX = 900 // 관계없는 선과 포개져 다른 연결로 보임
const LABEL = 200 // 설명을 가림
const WALL = 80 // 관계없는 상자를 지나거나 상자 테두리를 따라감
const CROSS = 50
const TURN = 40

/**
 * 연결선이 지나갈 길을 격자 위의 직각 선으로 정한다. 다른 항목을 피하고, 다른 선이나 설명과 포개지지 않는 길 가운데 짧고 덜 꺾이는 것을 고른다.
 * 한 곳에서 갈라지거나 한 곳으로 모이는 선은 줄기를 함께 쓴다. ids에 없는 선은 건드리지 않고 피하기만 한다.
 */
export function arrangeEdges(nodes: FlowNode[], edges: FlowEdge[], ids: Set<string>): FlowEdge[] {
  const rects = new Map(nodes.map((n): [string, Block] => {
    const size = sizeOf(n)
    return [n.id, { ...absolute(nodes, n.id), ...size, port: (n.type === 'host' ? HOST_SIZE.height : size.height) / 2 }]
  }))
  const solid = nodes.filter((n) => n.type !== 'group').map((n) => ({ id: n.id, near: grow(rects.get(n.id)!, 8) }))
  const boxes = nodes.filter((n) => n.type === 'group').map((n) => ({ id: n.id, rect: rects.get(n.id)! }))

  const build = (e: FlowEdge, s: End, t: End, bend: number): Option | undefined => {
    const points = stepPoints(s, t, bend)
    if (!points) return undefined
    const legs = points.slice(1).map((p, i) => span(points[i], p)).filter((leg) => leg.width + leg.height > 0)
    const [x0, y0] = [Math.min(...points.map((p) => p.x)), Math.min(...points.map((p) => p.y))]
    const bounds = { x: x0, y: y0, width: Math.max(...points.map((p) => p.x)) - x0, height: Math.max(...points.map((p) => p.y)) - y0 }
    const at = labelPoint(points)
    const half = 10 + e.data.label.length * 5
    const label = e.data.label ? { x: at.x - half, y: at.y - 11, width: half * 2, height: 22 } : undefined
    const base = legs.reduce((sum, leg) => sum + leg.width + leg.height, 0) + (legs.length - 1) * TURN
    return { source: s.side, target: t.side, bend, legs, bounds, label, base }
  }
  /** 다른 선과 상관없이 정해지는 비용 */
  const obstruction = (e: FlowEdge, o: Option): number => {
    let total = 0
    for (const id of [e.source, e.target]) if (o.legs.some((leg) => touches(leg, grow(rects.get(id)!, -2)))) total += HIT
    for (const n of solid) {
      if (n.id !== e.source && n.id !== e.target && touches(o.bounds, n.near) && o.legs.some((leg) => touches(leg, n.near))) total += HIT
    }
    for (const { id, rect } of boxes) {
      if (id === e.source || id === e.target || !touches(o.bounds, rect)) continue
      const { x, y, width, height } = rect
      const walls = [{ x, y, width, height: 0 }, { x, y: y + height, width, height: 0 }, { x, y, width: 0, height }, { x: x + width, y, width: 0, height }]
      if (o.legs.some((leg) => walls.some((w) => onTop(leg, w)))) total += WALL
      if (!isInside(nodes, e.source, id) && !isInside(nodes, e.target, id) && o.legs.some((leg) => touches(leg, rect))) total += WALL
    }
    return total
  }
  const linkable = (e: FlowEdge): boolean =>
    // 상자와 그 안의 항목을 잇는 선은 상자를 뚫어야 하므로 그대로 둔다.
    rects.has(e.source) && rects.has(e.target) && !isInside(nodes, e.source, e.target) && !isInside(nodes, e.target, e.source)

  const options = new Map<string, Option[]>()
  const chosen = new Map<string, Option>()
  for (const e of edges) {
    if (!linkable(e)) continue
    const [a, b] = [rects.get(e.source)!, rects.get(e.target)!]
    if (!ids.has(e.id)) {
      const now = build(e, endOf(a, (e.sourceHandle ?? 'right') as Side), endOf(b, (e.targetHandle ?? 'left') as Side), e.data.bend ?? 0)
      if (now) chosen.set(e.id, now)
      continue
    }
    const list = SIDES.flatMap((from) => SIDES.flatMap((to) => {
      const [s, t] = [endOf(a, from), endOf(b, to)]
      return bendsFor(s, t).flatMap((bend) => build(e, s, t, bend) ?? [])
    }))
    for (const o of list) o.base += obstruction(e, o)
    options.set(e.id, list.sort((p, q) => p.base - q.base).slice(0, 24))
  }

  const others = edges.filter(linkable)
  const cost = (e: FlowEdge, o: Option, limit: number): number => {
    let total = o.base
    const area = grow(o.bounds, 12)
    for (const x of others) {
      if (total >= limit) return total
      const p = x.id === e.id ? undefined : chosen.get(x.id)
      if (!p || !touches(area, grow(p.bounds, 12))) continue
      const pair = (x.source === e.source && x.target === e.target) || (x.source === e.target && x.target === e.source)
      const branch = !pair && (x.source === e.source || x.target === e.target)
      if (o.legs.some((leg) => p.legs.some((q) => onTop(leg, q)))) total += pair ? REPEAT : branch ? 0 : MIX
      if (!branch && o.legs.some((leg) => p.legs.some((q) => crosses(leg, q)))) total += CROSS
      if (p.label && o.legs.some((leg) => touches(leg, p.label!))) total += LABEL
      if (o.label && p.legs.some((leg) => touches(leg, o.label!))) total += LABEL
    }
    return total
  }
  // 짧은 선부터 자리를 잡고, 나중에 정한 선을 보며 다시 고른다. 늘 처음부터 정하므로 되풀이해도 결과가 같다.
  const order = edges.filter((e) => options.get(e.id)?.length).sort((p, q) => options.get(p.id)![0].base - options.get(q.id)![0].base)
  for (let pass = 0; pass < 3; pass++) {
    for (const e of order) {
      let best: { o: Option; c: number } | undefined
      for (const o of options.get(e.id)!) {
        const c = cost(e, o, best?.c ?? Infinity)
        if (!best || c < best.c) best = { o, c }
      }
      chosen.set(e.id, best!.o)
    }
  }
  return edges.map((e) => {
    const o = options.has(e.id) ? chosen.get(e.id) : undefined
    if (!o || (e.sourceHandle === o.source && e.targetHandle === o.target && e.data.path === 'step' && e.data.bend === o.bend)) return e
    return { ...e, sourceHandle: o.source, targetHandle: o.target, data: { ...e.data, path: 'step', bend: o.bend } }
  })
}
