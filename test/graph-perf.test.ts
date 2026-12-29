import { expect, test } from 'vitest'
import { groupNodes, reparent, type FlowNode } from '../src/renderer/src/topology/graph'

test('호스트 수백 개를 한꺼번에 놓거나 묶어도 화면이 멈추지 않는다', () => {
  const groups = Array.from({ length: 50 }, (_, i): FlowNode => ({
    id: `g${i}`, type: 'group', position: { x: i * 500, y: 0 }, width: 400, height: 400, data: { label: '', color: 'blue' }
  }))
  const hosts = Array.from({ length: 150 }, (_, i): FlowNode => ({
    id: `h${i}`, type: 'host', position: { x: i * 210, y: 1000 }, width: 200, height: 60, data: { hostId: 'h', label: '' }
  }))
  const nodes = [...groups, ...hosts]
  const ids = hosts.map((h) => h.id)
  const t = performance.now()
  expect(reparent(nodes, ids)).toBe(nodes)
  expect(groupNodes(nodes, ids)).toHaveLength(201)
  const ms = performance.now() - t
  console.log(`${Math.round(ms)}ms`)
  expect(ms).toBeLessThan(500)
}, 60_000)
