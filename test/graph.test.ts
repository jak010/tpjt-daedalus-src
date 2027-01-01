import { expect, test } from 'vitest'
import {
  absolute, addHost, addressLines, labelLines, addHostGroup, addHostInto, addMissingHosts, adopt, fitHosts, areaSources, arrange, buildFromGroups, gapsAround, groupHosts, groupNodes, growAround, HOST_SIZE, memoLines, reparent, settleIn, snapNodes, toDocument, ungroup, type FlowNode
} from '../src/renderer/src/topology/graph'
import type { HostView, Topology } from '../src/shared/types'

const host = (id: string) => ({ id, label: id, username: 'root', address: '10.0.0.1', port: 22 }) as HostView
const h = (id: string, x: number, y: number, parentId?: string): FlowNode => ({
  id, type: 'host', position: { x, y }, parentId, width: 200, height: 60, data: { hostId: id, label: id }
})
/** 지금 기본 크기로 놓은 호스트 */
const card = (id: string, x: number, y: number, parentId?: string): FlowNode => ({ ...h(id, x, y, parentId), ...HOST_SIZE })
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
  expect(absolute(nodes, added.id)).toEqual({ x: 180, y: 270 })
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
  for (const e of edges) expect(absolute(nodes, e.source).x + HOST_SIZE.width).toBeLessThan(absolute(nodes, e.target).x)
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

test('묶은 상자 안에 보이지만 고르지 않은 호스트를 찾아 넣을 수 있다', () => {
  const at = (id: string, x: number): FlowNode => ({ id, type: 'host', position: { x, y: 0 }, width: 200, height: 60, data: { hostId: id, label: id } })
  const nodes = groupNodes([at('a', 0), at('b', 240), at('c', 480), at('d', 900)], ['a', 'c'])
  const box = nodes.find((n) => n.type === 'group')!.id
  const names = (list: FlowNode[]): string[] => list.map((n) => n.id).sort()
  expect(names(groupHosts(nodes, box).members)).toEqual(['a', 'c'])
  expect(names(groupHosts(nodes, box).loose)).toEqual(['b'])
  const fixed = adopt(nodes, box, ['b'])
  expect(names(groupHosts(fixed, box).members)).toEqual(['a', 'b', 'c'])
  expect(groupHosts(fixed, box).loose).toEqual([])
  expect(absolute(fixed, 'b')).toEqual({ x: 240, y: 0 })
})

test('묶음은 연관 그림을 먼저, 나머지는 최근에 고친 그림부터 따른다', () => {
  const t = (id: string, updatedAt: number, groupIds: string[] = []): Topology => ({ id, name: id, updatedAt, groupIds, nodes: [], edges: [] })
  expect(areaSources([t('old', 1), t('linked', 0, ['g']), t('new', 2)], 'g').map((x) => x.id)).toEqual(['linked', 'new', 'old'])
})

test('격자에 맞추면 상자와 안의 항목이 모두 격자 위에 놓인다', () => {
  const nodes = [g('box', 13, 7, 305, 131), h('in', 24, 40, 'box'), h('out', 401, 333)]
  const all = snapNodes(nodes, new Set(['box', 'in', 'out']), 20)
  for (const n of all) for (const v of Object.values(absolute(all, n.id))) expect(Math.abs(v % 20)).toBe(0)
  expect(get(all, 'box')).toMatchObject({ width: 320, height: 140 })
  // 상자만 맞추면 안의 항목은 상자 안의 자리를 지킨다.
  expect(get(snapNodes(nodes, new Set(['box']), 20), 'in').position).toEqual({ x: 24, y: 40 })
})

test('이웃까지의 간격을 재고 양쪽이 같은지 알려준다', () => {
  const nodes = [h('a', 0, 0), h('b', 240, 0), h('c', 480, 0), h('below', 240, 100), h('far', 240, 2000)]
  const gaps = gapsAround(nodes, 'b')
  expect(gaps.map((x) => [x.dir, x.size, x.even])).toEqual([['row', 40, true], ['row', 40, true], ['col', 40, false]])
  // 자신을 담은 상자나 안에 든 항목은 이웃이 아니다.
  expect(gapsAround([g('box', 0, 0, 500, 300), h('in', 20, 40, 'box')], 'in')).toEqual([])
})

test('묶은 상자를 격자에 맞춰 옮겨도 안의 호스트가 격자에서 어긋나지 않는다', () => {
  const made = groupNodes([h('a', 0, 0), h('b', 240, 0)], ['a', 'b'])
  for (const n of made) for (const v of Object.values(absolute(made, n.id))) expect(Math.abs(v % 20)).toBe(0)
})

test('상자에 걸쳐 놓은 호스트도 들어가고, 상자가 커지며 다른 항목은 제자리에 있다', () => {
  // out은 상자 왼쪽으로 60%가 나가 있다.
  const nodes = [g('G', 0, 0, 300, 200), h('in', 20, 40, 'G'), h('out', -120, 110), h('far', -180, 300)]
  const joined = reparent(nodes, ['out'])
  expect(get(joined, 'out').parentId).toBe('G')
  const grown = growAround(joined, ['out'])
  expect(absolute(grown, 'in')).toEqual({ x: 20, y: 40 })
  expect(absolute(grown, 'out')).toEqual({ x: -120, y: 110 })
  expect(get(grown, 'G')).toMatchObject({ position: { x: -140, y: 0 }, width: 440, height: 200 })
  expect(reparent(nodes, ['far'])).toBe(nodes)
  // 이미 묶인 호스트는 중심이 벗어나면 빠진다.
  expect(get(reparent([g('G', 0, 0, 300, 200), h('in', -120, 40, 'G')], ['in']), 'in').parentId).toBeUndefined()
})

test('고른 상자의 빈자리에 호스트를 넣고, 자리가 없으면 상자를 키운다', () => {
  let nodes: FlowNode[] = [g('G', 100, 100, 540, 120), card('a', 20, 40, 'G')]
  nodes = addHostInto(nodes, 'G', host('b'))
  const added = (id: string) => nodes.find((n) => n.type === 'host' && n.data.hostId === id)!
  expect(added('b')).toMatchObject({ parentId: 'G', position: { x: 280, y: 40 } })
  expect(get(nodes, 'G').height).toBe(120)
  nodes = addHostInto(nodes, 'G', host('c'))
  expect(added('c')).toMatchObject({ parentId: 'G', position: { x: 20, y: 120 } })
  expect(get(nodes, 'G').height).toBe(200)
})

test('꽉 찬 상자에 놓은 호스트는 기존 호스트를 가리지 않는 자리로 간다', () => {
  const nodes = settleIn([g('G', 0, 0, 240, 120), h('a', 20, 40, 'G'), h('b', 30, 50, 'G')], ['b'])
  expect(get(nodes, 'a').position).toEqual({ x: 20, y: 40 })
  expect(get(nodes, 'b').position).toEqual({ x: 20, y: 120 })
  expect(get(nodes, 'G').height).toBe(200)
})

test('묶음을 정렬하면 줄을 지키며 간격이 같아지고 상자가 맞춰진다', () => {
  // 두 줄로 비뚤게 놓여 있고, 가로 간격은 38, 44, 세로는 약 30이다.
  const nodes = [g('G', 0, 0, 900, 400), h('a', 30, 50, 'G'), h('b', 268, 62, 'G'), h('c', 512, 45, 'G'), h('d', 90, 160, 'G')]
  const auto = arrange(nodes, ['G'])
  expect(['a', 'b', 'c', 'd'].map((id) => get(auto, id).position)).toEqual([{ x: 20, y: 40 }, { x: 260, y: 40 }, { x: 500, y: 40 }, { x: 20, y: 140 }])
  expect(get(auto, 'G')).toMatchObject({ position: { x: 0, y: 0 }, width: 720, height: 220 })
  expect(arrange(auto, ['G'])).toEqual(auto) // 다시 눌러도 그대로다.
  const col = arrange(nodes, ['G'], 'col', 80)
  expect(['a', 'b', 'c', 'd'].map((id) => get(col, id).position.x)).toEqual([20, 20, 20, 20])
  expect(new Set(['a', 'b', 'c', 'd'].map((id) => get(col, id).position.y))).toEqual(new Set([40, 180, 320, 460]))
})

test('겹친 상자는 안쪽부터 정렬해 바깥 상자에 다 들어간다', () => {
  const nodes = [g('out', 0, 0, 300, 200), g('in', 20, 40, 220, 100, 'out'), h('x', 10, 30, 'in'), h('y', 150, 35, 'in'), h('z', 30, 160, 'out')]
  const next = arrange(nodes, ['out'], 'keep', 20)
  expect(get(next, 'in')).toMatchObject({ width: 460, height: 120 })
  expect(get(next, 'z').position).toEqual({ x: 20, y: 180 })
  expect(get(next, 'out')).toMatchObject({ width: 500, height: 260 })
})

test('크기가 다른 도형이 섞여도 자동 간격 정렬을 되풀이해 넓어지지 않는다', () => {
  const note = (id: string, x: number, y: number): FlowNode => ({ id, type: 'shape', position: { x, y }, parentId: 'G', width: 150, height: 90, data: { label: id, icon: 'note' } })
  const once = arrange([g('G', 0, 0, 700, 400), note('n', 20, 40), h('a', 210, 45, 'G'), h('b', 20, 170, 'G'), note('m', 260, 165)], ['G'])
  expect(arrange(once, ['G'])).toEqual(once)
})

test('어긋나게 나란히 놓은 호스트는 한 줄로, 아래에 놓은 호스트는 다음 줄로 본다', () => {
  const at = (x: number, y: number) => get(arrange([g('G', 0, 0, 600, 300), h('a', 26, 47, 'G'), h('b', x, y, 'G')], ['G']), 'b').position
  expect(at(300, 90).y).toBe(40)
  expect(at(40, 100).y).toBeGreaterThan(100)
})

test('메모가 길면 폭은 그대로 두고 카드를 아래로 늘리며, 아래 항목과 상자를 그만큼 옮긴다', () => {
  const H = [{ id: 'a', label: 'a', username: 'root', address: '10.0.0.5', port: 22, memo: '재시작하기 전에 담당자에게 알려 주세요.' }, { id: 'b', label: 'b', username: 'root', address: '10.0.0.6', port: 22, memo: '짧은 메모' }]
  const nodes = [g('G', 0, 0, 280, 200), card('a', 20, 40, 'G'), card('b', 20, 120, 'G'), card('out', 0, 240)]
  const next = fitHosts(nodes, H)
  const by = get(next, 'a').height! - 60
  expect(by).toBeGreaterThan(0)
  expect(by % 20).toBe(0)
  expect([get(next, 'a').width, get(next, 'b').height]).toEqual([240, 60])
  expect([get(next, 'b').position.y, get(next, 'G').height, get(next, 'out').position.y]).toEqual([120 + by, 200 + by, 240 + by])
  expect(fitHosts(next, H)).toBe(next) // 되풀이해도 더 움직이지 않는다
  expect(fitHosts(next, H.map((x) => ({ ...x, memo: undefined }))).map((n) => [n.position, n.width, n.height])).toEqual(nodes.map((n) => [n.position, n.width, n.height]))
})

test('메모의 줄 수: 직접 바꾼 줄을 지키고, 긴 낱말은 나누며, 너무 길면 제한한다', () => {
  const lines = (memo?: string) => memoLines({ memo })
  expect([lines(), lines('  '), lines('짧은 메모'), lines('첫 줄\n둘째 줄')]).toEqual([0, 0, 1, 2])
  expect(lines('a'.repeat(50))).toBe(2)
  expect(lines('가'.repeat(1000))).toBe(8)
})

test('이름이나 접속 정보가 길어도 폭은 같고, 줄을 나눠 아래로 늘린다', () => {
  const H = ['a', 'name', 'addr', 'b'].map((id) => ({ id, label: id, username: 'root', address: '10.0.0.5', port: 22 }))
  H[1].label = 'production-payment-gateway-web-server-ap-northeast-2'
  H[2].address = 'ec2-3-35-100-200.ap-northeast-2.compute.amazonaws.com'
  const nodes = [g('G', 0, 0, 560, 220), card('a', 20, 40, 'G'), card('name', 300, 40, 'G'), card('addr', 20, 140, 'G'), card('b', 300, 240)]
  const next = fitHosts(nodes, H)
  expect(H.map((x) => get(next, x.id).width)).toEqual([240, 240, 240, 240])
  expect(get(next, 'a').height).toBe(60)
  for (const id of ['name', 'addr']) expect(get(next, id).height).toBeGreaterThan(60)
  expect(fitHosts(next, H)).toBe(next) // 되풀이해도 더 움직이지 않는다
  expect(labelLines(H[1].label).join('')).toBe(H[1].label)
  expect(addressLines(H[2]).join('')).toBe(`root@${H[2].address}:22`)
  expect(addressLines({ ...H[0], username: 'ubuntu', address: '192.168.100.100' })).toEqual(['ubuntu@192.168.100.100:22'])
  expect(addressLines({ ...H[0], username: 'administrator', address: '192.168.100.100' })).toEqual(['administrator@', '192.168.100.100:22'])
})

test('예전 폭으로 저장한 카드는 지금 폭으로 맞추고, 오른쪽 항목과 상자를 그만큼 옮긴다', () => {
  const H = ['wide', 'b', 'out'].map((id) => ({ id, label: id, username: 'root', address: '10.0.0.5', port: 22 }))
  const fitted = (width: number, x: number, boxWidth: number, out: number): unknown[] => {
    const next = fitHosts([g('G', 0, 0, boxWidth, 140), { ...h('wide', 20, 40, 'G'), width }, card('b', x, 40, 'G'), card('out', out, 40)], H)
    return [get(next, 'wide').width, get(next, 'b').position.x, get(next, 'G').width, get(next, 'out').position.x]
  }
  expect(fitted(480, 560, 820, 880)).toEqual([240, 320, 580, 640])
  expect(fitted(200, 280, 540, 600)).toEqual([240, 320, 580, 640])
})
