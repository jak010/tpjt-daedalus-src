import { mkdtempSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { importFromOldName, maskSecret, Store, type Cipher } from '../src/main/store'
import type { HostInput } from '../src/shared/types'

const cipher: Cipher = {
  available: () => true,
  encrypt: (t) => Buffer.from(t).reverse().toString('base64'),
  decrypt: (d) => Buffer.from(d, 'base64').reverse().toString()
}
const dir = () => mkdtempSync(join(tmpdir(), 'daedalus-store-'))
const input = (over: Partial<HostInput> = {}): HostInput => ({
  label: 'web', address: '10.0.0.1', port: 22, username: 'root', auth: 'password', tags: [], ...over
})

test('비밀번호는 렌더러용 정보와 저장 파일에 평문으로 남지 않는다', () => {
  const d = dir()
  const store = new Store(d, cipher)
  const host = store.saveHost(input({ password: 'hunter2-secret' }))
  expect(host.hasPassword).toBe(true)
  expect(JSON.stringify(store.hosts())).not.toContain('hunter2-secret')
  expect(readFileSync(join(d, 'daedalus.json'), 'utf8')).not.toContain('hunter2-secret')
  expect(new Store(d, cipher).secret(host.id, 'password')).toBe('hunter2-secret')
})

test('수정할 때 비밀번호를 생략하면 유지하고 null이면 지운다', () => {
  const store = new Store(dir(), cipher)
  const { id } = store.saveHost(input({ password: 'a' }))
  store.saveHost(input({ id, label: 'web2' }))
  expect(store.secret(id, 'password')).toBe('a')
  store.saveHost(input({ id, password: null }))
  expect(store.secret(id, 'password')).toBeUndefined()
})

test('점프 호스트 순환과 사용 중인 점프 호스트 삭제를 막는다', () => {
  const store = new Store(dir(), cipher)
  const a = store.saveHost(input({ label: 'a' }))
  const b = store.saveHost(input({ label: 'b', jumpHostId: a.id }))
  expect(() => store.saveHost(input({ id: a.id, jumpHostId: b.id }))).toThrow('순환')
  expect(() => store.deleteHost(a.id)).toThrow('사용 중')
})

test('손상된 저장 파일은 덮어쓰지 않고 보관한다', () => {
  const d = dir()
  writeFileSync(join(d, 'daedalus.json'), '{broken')
  const store = new Store(d, cipher)
  expect(store.hosts()).toEqual([])
  expect(store.warning).toBeTruthy()
  const backup = readdirSync(d).find((f) => f.includes('.broken-'))!
  expect(readFileSync(join(d, backup), 'utf8')).toBe('{broken')
})

test('이전 데이터의 그룹 이름은 그룹 항목으로 옮겨진다', () => {
  const d = dir()
  const store = new Store(d, cipher)
  store.saveHost(input({ group: '운영' }))
  const file = join(d, 'daedalus.json')
  const { groups: _, ...old } = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify(old))
  expect(new Store(d, cipher).groups()).toMatchObject([{ name: '운영' }])
})

test('그룹 이름을 바꾸면 구성원에 반영되고, 삭제하면 호스트는 남고 연관만 끊긴다', () => {
  const store = new Store(dir(), cipher)
  const a = store.saveHost(input({ label: 'a', group: '운영' }))
  const b = store.saveHost(input({ label: 'b', group: '운영' }))
  const c = store.saveHost(input({ label: 'c' }))
  const { id } = store.groups()[0]
  store.saveGroup({ id, name: '프로덕션', color: '#123456', hostIds: [a.id, c.id] })
  expect(store.hosts().map((h) => h.group)).toEqual(['프로덕션', undefined, '프로덕션'])
  expect(() => store.saveGroup({ name: '프로덕션', color: 'red', hostIds: [b.id] })).toThrow('이미')
  store.saveTopology({ id: 't', name: 't', groupIds: [id, 'other'], nodes: [], edges: [], updatedAt: 0 })
  store.deleteGroup(id)
  expect(store.hosts().map((h) => h.group)).toEqual([undefined, undefined, undefined])
  expect(store.topologies()[0].groupIds).toEqual(['other'])
})

test('이전 이름(thirdeye)의 데이터를 처음 한 번만 복사하고 원본은 그대로 둔다', () => {
  const old = dir()
  const now = join(dir(), 'daedalus')
  importFromOldName(old, now) // 이전 데이터가 없으면 아무 일도 하지 않는다
  expect(new Store(now, cipher).hosts()).toEqual([])

  const source = new Store(old, cipher)
  const { id } = source.saveHost(input({ label: '이전', group: '운영', password: 'a' }))
  source.saveTopology({ id: 't', name: '그림', nodes: [], edges: [], updatedAt: 0 })
  renameSync(join(old, 'daedalus.json'), join(old, 'thirdeye.json'))
  const original = readFileSync(join(old, 'thirdeye.json'), 'utf8')

  const fresh = join(dir(), 'daedalus')
  importFromOldName(old, fresh)
  const store = new Store(fresh, cipher)
  expect(store.hosts()).toMatchObject([{ id, label: '이전', group: '운영', hasPassword: false }])
  expect(store.topologies()).toHaveLength(1)
  expect(statSync(join(fresh, 'daedalus.json')).mode & 0o777).toBe(0o600)

  store.saveHost(input({ id, label: '새 이름' }))
  importFromOldName(old, fresh) // 다시 켜도 새 데이터를 덮지 않는다
  expect(new Store(fresh, cipher).hosts()[0].label).toBe('새 이름')
  expect(readFileSync(join(old, 'thirdeye.json'), 'utf8')).toBe(original)

  const broken = dir()
  writeFileSync(join(broken, 'thirdeye.json'), '{broken')
  const target = dir()
  importFromOldName(broken, target)
  expect(new Store(target, cipher).warning).toBeTruthy()
})

test('비밀번호는 앞뒤 일부만 남기고 가린다', () => {
  expect(maskSecret('sunny-day-2027')).toBe('sun••••027')
  expect(maskSecret('hunter22')).toBe('hu••••22')
  expect(maskSecret('abc12')).toBe('a••••2')
  expect(maskSecret('abc')).toBe('••••')
})
