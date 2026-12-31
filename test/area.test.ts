import { expect, test } from 'vitest'
import { byArea, groupAreas } from '../src/renderer/src/topology/graph'
import type { HostView, Topology } from '../src/shared/types'

const host = (id: string): HostView => ({ id, label: id, address: id, port: 22, username: 'u', auth: 'auto', tags: [], createdAt: 0, hasPassword: false, hasPassphrase: false })
const box = (id: string, label: string, parentId?: string) => ({ id, type: 'group' as const, position: { x: 0, y: 0 }, width: 1, height: 1, parentId, data: { label, color: 'blue' } })
const node = (id: string, parentId?: string) => ({ id: `n-${id}`, type: 'host' as const, position: { x: 0, y: 0 }, width: 1, height: 1, parentId, data: { hostId: id, label: id } })
const topo = (id: string, nodes: Topology['nodes']): Topology => ({ id, name: id, nodes, edges: [], updatedAt: 0 })

test('토폴로지의 상자별로 호스트를 빠짐없이 한 번씩 나눈다', () => {
  const t1 = topo('t1', [box('o', '밖'), box('i', '안', 'o'), node('a', 'i'), node('b', 'o'), node('c')])
  const t2 = topo('t2', [box('x', '둘째'), node('a', 'x'), node('c', 'x')])
  const view = byArea(['a', 'b', 'c', 'd'].map(host), [t1, t2]).map((s) => [s.area?.label, s.hosts.map((h) => h.id)])
  expect(view).toEqual([['밖', ['b']], ['밖 › 안', ['a']], ['둘째', ['c']], [undefined, ['d']]])
  expect(byArea([host('a')], [])).toEqual([{ hosts: [host('a')] }])
  expect(byArea([], [t1])).toEqual([])
})

test('묶음이 있는 그룹에서만 나머지 호스트를 미지정으로 묶는다', () => {
  const t = topo('t', [box('x', '웹'), node('a', 'x'), node('b')])
  const [a, b, c] = ['a', 'b', 'c'].map(host)
  const view = (...args: Parameters<typeof groupAreas>) => groupAreas(...args).map((s) => [s.area?.label, s.hosts.map((h) => h.id)])
  expect(view([a, b, c], [a, b, c], [t], 'g')).toEqual([['웹', ['a']], ['미지정', ['b', 'c']]])
  expect(view([b], [a, b, c], [t], 'g')).toEqual([['미지정', ['b']]]) // 검색 결과에 묶인 호스트가 없어도 같다.
  expect(view([a], [a], [t], 'g')).toEqual([['웹', ['a']]])
  expect(view([b, c], [b, c], [t], 'g')).toEqual([[undefined, ['b', 'c']]])
  expect(view([a, b], [a, b], [t])).toEqual([['웹', ['a']], [undefined, ['b']]]) // 그룹 없음
})
