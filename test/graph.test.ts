import { expect, test } from 'vitest'
import {
  absolute, addHost, addHostGroup, addMissingHosts, buildFromGroups, groupNodes, reparent, toDocument, ungroup, type FlowNode
} from '../src/renderer/src/topology/graph'
import type { HostView } from '../src/shared/types'

const host = (id: string) => ({ id, label: id }) as HostView
const h = (id: string, x: number, y: number, parentId?: string): FlowNode => ({
  id, type: 'host', position: { x, y }, parentId, width: 200, height: 60, data: { hostId: id, label: id }
})
const g = (id: string, x: number, y: number, w: number, ht: number, parentId?: string): FlowNode => ({
  id, type: 'group', position: { x, y }, parentId, width: w, height: ht, data: { label: id, color: 'blue' }
})
const get = (nodes: FlowNode[], id: string) => nodes.find((n) => n.id === id)!

test('그룹 위에 놓으면 화면 위치를 유지한 채 소속되고, 밖으로 끌면 빠진다', () => {
  let nodes = reparent([g('G', 100, 100, 500, 400), h('a', 200, 200)], ['a'])
  expect(get(nodes, 'a')).toMatchObject({ parentId: 'G', position: { x: 100, y: 100 } })
  nodes = reparent(nodes.map((n) => (n.id === 'a' ? { ...n, position: { x: 900, y: 0 } } : n)), ['a'])
  expect(get(nodes, 'a')).toMatchObject({ parentId: undefined, position: { x: 1000, y: 100 } })
})

test('겹친 그룹에서는 가장 안쪽에 들어가며, 그룹은 자기 하위 그룹에 들어가지 않는다', () => {
  const nodes = [g('out', 0, 0, 1000, 1000), g('in', 100, 100, 500, 500, 'out'), h('a', 200, 200)]
  expect(get(reparent(nodes, ['a']), 'a').parentId).toBe('in')
  expect(get(reparent(nodes, ['out']), 'out').parentId).toBeUndefined()
})

test('그룹과 구성원을 함께 끌면 소속이 유지된다', () => {
  const nodes = [g('G', 0, 0, 300, 200), h('a', 20, 40, 'G')]
  expect(reparent(nodes, ['G', 'a'])).toBe(nodes)
})

test('묶었다가 풀면 원래 위치로 돌아온다', () => {
  const nodes = [h('a', 50, 60), h('b', 400, 300), h('c', 900, 900)]
  const grouped = groupNodes(nodes, ['a', 'b'])
  const group = grouped.find((n) => n.type === 'group')!
  expect(grouped[0]).toBe(group)
  expect(absolute(grouped, 'b')).toEqual({ x: 400, y: 300 })
  expect(get(grouped, 'c').parentId).toBeUndefined()
  const back = ungroup(grouped, group.id)
  const doc = (list: FlowNode[]) => toDocument(list, []).nodes.sort((a, b) => a.id.localeCompare(b.id))
  expect(doc(back)).toEqual(doc(nodes))
})

test('그룹 안에서 다시 묶고 풀 수 있다', () => {
  const nodes = [g('G', 100, 100, 800, 600), h('a', 50, 60, 'G'), h('b', 400, 300, 'G')]
  const grouped = groupNodes(nodes, ['a', 'b'])
  const inner = grouped.find((n) => n.type === 'group' && n.id !== 'G')!
  expect(inner.parentId).toBe('G')
  expect(absolute(grouped, 'a')).toEqual({ x: 150, y: 160 })
  expect(get(ungroup(grouped, inner.id), 'a')).toMatchObject({ parentId: 'G', position: { x: 50, y: 60 } })
})

test('목록에서 끌어온 호스트는 놓은 지점의 그룹에 들어간다', () => {
  const nodes = addHost([g('G', 100, 100, 500, 400)], host('x'), { x: 300, y: 300 })
  const added = nodes.find((n) => n.type === 'host')!
  expect(added.parentId).toBe('G')
  expect(absolute(nodes, added.id)).toEqual({ x: 200, y: 270 })
})

test('호스트 묶음을 끌어오면 모든 구성원이 그룹 영역 안에 놓인다', () => {
  const nodes = addHostGroup([], { name: '운영', color: 'blue' }, ['a', 'b', 'c', 'd', 'e'].map(host), { x: 0, y: 0 })
  const group = nodes[0]
  const members = nodes.slice(1)
  expect(members).toHaveLength(5)
  for (const m of members) {
    expect(m.parentId).toBe(group.id)
    expect(m.position.x + m.width!).toBeLessThan(group.width!)
    expect(m.position.y + m.height!).toBeLessThan(group.height!)
  }
})

const G = (name: string) => ({ id: `g-${name}`, name, color: '#112233' })
const m = (id: string, group?: string, jumpHostId?: string) => ({ id, label: id, group, jumpHostId }) as HostView

test('그룹으로 만든 그림은 점프 관계를 선으로 잇고 그룹 밖 점프 호스트도 포함한다', () => {
  const hosts = [m('gw'), m('b', 'A', 'gw'), m('w1', 'A', 'b'), m('w2', 'A', 'b'), m('db', 'B', 'b'), m('etc', 'C')]
  const { nodes, edges } = buildFromGroups([G('A'), G('B')], hosts, true)
  const label = (id: string) => nodes.find((n) => n.id === id)!.data.label
  expect(edges.map((e) => `${label(e.source)}>${label(e.target)}`).sort()).toEqual(['b>db', 'b>w1', 'b>w2', 'gw>b'])
  expect(nodes.some((n) => n.data.label === 'etc')).toBe(false)
  for (const e of edges) expect(absolute(nodes, e.source).x + 200).toBeLessThan(absolute(nodes, e.target).x)
  const plain = buildFromGroups([G('A')], hosts, false)
  expect(plain.edges).toEqual([])
  expect(plain.nodes.filter((n) => n.type === 'host')).toHaveLength(3)
})

test('빠진 호스트는 그룹 상자를 늘려 겹치지 않게 채우고, 상자가 없으면 새로 만든다', () => {
  const start = buildFromGroups([G('A')], [m('a', 'A')], true).nodes
  const next = addMissingHosts(start, G('A'), [m('b', 'A'), m('c', 'A')])
  const box = next[0]
  const members = next.filter((n) => n.parentId === box.id).sort((x, y) => x.position.y - y.position.y)
  expect(members.map((n) => n.data.label)).toEqual(['a', 'b', 'c'])
  expect(members[1].position.y).toBeGreaterThanOrEqual(members[0].position.y + 60)
  expect(members[2].position.y + 60).toBeLessThan(box.height!)
  expect(addMissingHosts([], G('A'), [m('a', 'A')])).toHaveLength(2)
})
