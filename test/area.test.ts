import { expect, test } from 'vitest'
import { byArea } from '../src/renderer/src/topology/graph'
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
