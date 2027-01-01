import { expect, test } from 'vitest'
import { DEFAULT_EDGE, type FlowEdge, type FlowNode } from '../src/renderer/src/topology/graph'
import { arrangeEdges, stepPoints, type End, type Side } from '../src/renderer/src/topology/route'

const h = (id: string, x: number, y: number, parentId?: string): FlowNode => ({
  id, type: 'host', position: { x, y }, parentId, width: 200, height: 60, data: { hostId: id, label: id }
})
const g = (id: string, x: number, y: number, w: number, ht: number): FlowNode => ({ id, type: 'group', position: { x, y }, width: w, height: ht, data: { label: id, color: 'blue' } })
const line = (id: string, source: string, target: string, label = ''): FlowEdge => ({ id, source, target, sourceHandle: 'left', targetHandle: 'left', data: { ...DEFAULT_EDGE, label } })
const all = (edges: FlowEdge[]) => new Set(edges.map((e) => e.id))
const sides = (e: FlowEdge) => `${e.sourceHandle}>${e.targetHandle}`

/** 화면에 그려질 꼭짓점 */
const drawn = (nodes: FlowNode[], e: FlowEdge) => {
  const end = (id: string, side: Side): End => {
    const n = nodes.find((x) => x.id === id)!
    const p = nodes.find((x) => x.id === n.parentId)?.position ?? { x: 0, y: 0 }
    const [x, y, w, ht] = [n.position.x + p.x, n.position.y + p.y, n.width!, n.height!]
    return { side, x: side === 'left' ? x - 4.5 : side === 'right' ? x + w + 4.5 : x + w / 2, y: side === 'top' ? y - 4.5 : side === 'bottom' ? y + ht + 4.5 : y + (n.type === 'host' ? 30 : ht / 2) }
  }
  return stepPoints(end(e.source, e.sourceHandle as Side), end(e.target, e.targetHandle as Side), e.data.bend!)!
}
const legs = (nodes: FlowNode[], e: FlowEdge) => drawn(nodes, e).slice(1).map((p, i) => [drawn(nodes, e)[i], p] as const)

test('마주 보는 면끼리 곧게 잇고, 어긋나면 격자선 위에서 직각으로 꺾는다', () => {
  const nodes = [h('a', 0, 0), h('right', 400, 0), h('below', 0, 300), h('off', 400, 200)]
  const next = arrangeEdges(nodes, [line('1', 'a', 'right'), line('2', 'a', 'below'), line('3', 'a', 'off')], new Set(['1', '2', '3']))
  expect(next.slice(0, 2).map(sides)).toEqual(['right>left', 'bottom>top'])
  expect(next.slice(0, 2).map((e) => drawn(nodes, e).length)).toEqual([2, 2])
  for (const e of next) {
    expect(e.data.path).toBe('step')
    for (const [p, q] of legs(nodes, e)) expect(p.x === q.x || p.y === q.y).toBe(true)
    for (const p of drawn(nodes, e).slice(1, -1)) expect(p.x % 20 === 0 || p.y % 20 === 0).toBe(true)
  }
})

test('높이가 다른 호스트도 윗줄을 맞추면 곧게 잇는다', () => {
  const nodes = [h('a', 0, 0), { ...h('tall', 400, 0), height: 140 }]
  const [e] = arrangeEdges(nodes, [line('1', 'a', 'tall')], new Set(['1']))
  expect([sides(e), e.data.bend]).toEqual(['right>left', expect.any(Number)])
  expect(drawn(nodes, e)).toHaveLength(2)
})

test('사이에 낀 호스트를 가로지르지 않고 돌아간다', () => {
  const nodes = [h('a', 0, 0), h('mid', 300, 0), h('b', 600, 0)]
  const [e] = arrangeEdges(nodes, [line('1', 'a', 'b')], new Set(['1']))
  for (const [p, q] of legs(nodes, e)) {
    const hit = Math.min(p.x, q.x) < 500 && Math.max(p.x, q.x) > 300 && Math.min(p.y, q.y) < 60 && Math.max(p.y, q.y) > 0
    expect(hit).toBe(false)
  }
})

test('오가는 선과 관계없는 선은 서로 포개지지 않는다', () => {
  const nodes = [h('a', 0, 0), h('b', 360, 0), h('c', 0, 180), h('d', 360, 280), h('e', 0, 360)]
  const edges = [line('1', 'a', 'b'), line('2', 'a', 'c'), line('3', 'a', 'd'), line('4', 'd', 'a'), line('5', 'c', 'e')]
  const next = arrangeEdges(nodes, edges, all(edges))
  const shared = (x: FlowEdge, y: FlowEdge) => legs(nodes, x).some(([p, q]) => legs(nodes, y).some(([r, s]) =>
    (p.y === q.y && r.y === s.y && p.y === r.y && Math.min(Math.max(p.x, q.x), Math.max(r.x, s.x)) - Math.max(Math.min(p.x, q.x), Math.min(r.x, s.x)) > 8) ||
    (p.x === q.x && r.x === s.x && p.x === r.x && Math.min(Math.max(p.y, q.y), Math.max(r.y, s.y)) - Math.max(Math.min(p.y, q.y), Math.min(r.y, s.y)) > 8)))
  for (const other of [0, 1, 2, 4]) expect(shared(next[3], next[other])).toBe(false)
  expect(arrangeEdges(nodes, next, all(next))).toEqual(next) // 되풀이해도 같다
})

test('고르지 않은 선과, 상자와 그 안을 잇는 선은 건드리지 않는다', () => {
  const nodes = [g('G', 1000, 0, 300, 200), h('in', 20, 40, 'G'), h('out', 0, 40)]
  const edges = [line('1', 'G', 'in'), line('2', 'in', 'out'), line('3', 'out', 'in')]
  const next = arrangeEdges(nodes, edges, new Set(['1', '2']))
  expect(next[0]).toBe(edges[0])
  expect(sides(next[1])).toBe('left>right')
  expect(next[2]).toBe(edges[2])
})

test('조금 어긋난 끝은 꺾지 않고, 이을 수 없게 옮겨지면 알려준다', () => {
  expect(stepPoints({ x: 0, y: 0, side: 'right' }, { x: 100, y: 4, side: 'left' }, 0)).toHaveLength(2)
  expect(stepPoints({ x: 0, y: 0, side: 'right' }, { x: -100, y: 50, side: 'left' }, 0)).toBeUndefined()
})

test('호스트 500개를 잇는 선도 금방 정렬한다', () => {
  const nodes = Array.from({ length: 500 }, (_, i) => h(`n${i}`, (i % 25) * 260, Math.floor(i / 25) * 120))
  const edges = Array.from({ length: 499 }, (_, i) => line(`e${i}`, `n${i}`, `n${(i * 7 + 1) % 500}`)).filter((e) => e.source !== e.target)
  const start = performance.now()
  arrangeEdges(nodes, edges, all(edges))
  const took = performance.now() - start
  console.log(`연결선 ${edges.length}개 정렬: ${took.toFixed(0)}ms`)
  expect(took).toBeLessThan(5000)
})
