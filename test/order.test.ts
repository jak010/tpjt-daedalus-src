import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { readSetup, writeSetup } from '../src/main/setup'
import { Store, type Cipher } from '../src/main/store'
import { byGroup, moved, topologySections } from '../src/renderer/src/order'

const cipher: Cipher = { available: () => true, encrypt: (t) => t, decrypt: (d) => d }
const make = () => new Store(mkdtempSync(join(tmpdir(), 'daedalus-order-')), cipher)
const add = (s: Store, label: string, group?: string) => s.saveHost({ label, address: '10.0.0.1', port: 22, username: 'root', auth: 'auto', tags: [], group }).id
const seen = (s: Store) => byGroup(s.hosts(), s.groups(), s.order()).map(([name, hosts]) => `${name}:${hosts.map((h) => h.label)}`)

test('target의 앞이나 뒤로 옮긴다', () => {
  expect(moved(['a', 'b', 'c'], 'a', 'c', true)).toEqual(['b', 'c', 'a'])
  expect(moved(['a', 'b', 'c'], 'c', 'a', false)).toEqual(['c', 'a', 'b'])
  expect(moved(['a', 'b'], 'a', 'a', true)).toEqual(['a', 'b'])
  expect(moved(['a', 'b'], 'a', 'x', true)).toEqual(['a', 'b'])
})

test('이름순이 기본이고, 직접 정렬은 저장한 순서를 따르며 새 호스트는 뒤에 붙는다', () => {
  const s = make()
  const [b, a, c] = [add(s, 'b', '운영'), add(s, 'a', '운영'), add(s, 'c', '개발')]
  add(s, 'z')
  expect(seen(s)).toEqual(['개발:c', '운영:a,b', ':z'])
  s.saveOrder({ order: 'manual', hosts: [b, a, c], groups: s.groups().map((g) => g.id) })
  expect(seen(s)).toEqual(['운영:b,a', '개발:c', ':z'])
  add(s, '0', '운영')
  expect(seen(s)[0]).toBe('운영:b,a,0')
  s.saveOrder({ order: 'name' })
  expect(seen(s)).toEqual(['개발:c', '운영:0,a,b', ':z'])
  s.saveOrder({ order: 'manual' })
  expect(seen(s)[0]).toBe('운영:b,a,0') // 이름순으로 봤다가 돌아와도 정한 순서가 남아 있다
})

test('빈 환경으로 옮기면 정렬도 따라가고, 쓰던 환경의 정렬은 바꾸지 않는다', () => {
  const s = make()
  const [b, a] = [add(s, 'b', '운영'), add(s, 'a', '운영')]
  s.saveOrder({ order: 'manual', hosts: [b, a] })
  const file = readSetup(writeSetup(s.setup(), '/x'))
  const fresh = make()
  fresh.applySetup(file)
  expect(seen(fresh)).toEqual(['운영:b,a'])
  const used = make()
  add(used, 'x')
  used.applySetup(file)
  expect(used.order()).toBeUndefined()
})

test('토폴로지를 속한 그룹별로 나누고, 없어진 그룹의 그림은 그룹 없음으로 모은다', () => {
  const groups = [{ id: 'b', name: '나', color: 'blue' }, { id: 'a', name: '가', color: 'red' }, { id: 'c', name: '빈 그룹', color: 'red' }]
  const draw = (id: string, groupId?: string) => ({ id, name: id, groupId, nodes: [], edges: [], updatedAt: 0 })
  const all = [draw('1'), draw('2', 'b'), draw('3', 'a'), draw('4', 'b'), draw('5', '지운 그룹')]
  const look = (order?: 'manual') => topologySections(all, groups, order).map((s) => `${s.group?.name ?? ''}:${s.items.map((t) => t.id)}`)
  expect(look()).toEqual(['가:3', '나:2,4', ':1,5'])
  expect(look('manual')).toEqual(['나:2,4', '가:3', ':1,5'])
})

test('여러 그룹을 지정하던 데이터는 첫 그룹만 남기고 원본을 옆에 둔다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'daedalus-order-'))
  const file = join(dir, 'daedalus.json')
  const t = (id: string, groupIds?: string[]) => ({ id, name: id, groupIds, nodes: [], edges: [], updatedAt: 7 })
  const old = JSON.stringify({ version: 1, hosts: [], groups: [{ id: 'a', name: '가', color: 'red' }, { id: 'b', name: '나', color: 'red' }], topologies: [t('1', ['b', 'a']), t('2', ['지운 그룹', 'a']), t('3', []), t('4')] })
  writeFileSync(file, old)
  const look = () => new Store(dir, cipher).topologies().map((x) => x.groupId)
  expect(look()).toEqual(['b', 'a', undefined, undefined])
  expect(readFileSync(file, 'utf8')).not.toContain('groupIds')
  expect(readFileSync(`${file}.before-one-group`, 'utf8')).toBe(old)
  expect(look()).toEqual(['b', 'a', undefined, undefined])
  const exported = JSON.parse(writeSetup(new Store(dir, cipher).setup(), '/x'))
  exported.topologies[0] = { ...exported.topologies[0], groupId: undefined, groupIds: ['b', 'a'] }
  expect(readSetup(JSON.stringify(exported)).topologies[0].groupId).toBe('b')
})
