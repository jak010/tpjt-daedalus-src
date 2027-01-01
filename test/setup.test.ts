import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { readSetup, writeSetup } from '../src/main/setup'
import { Store, type Cipher } from '../src/main/store'
import { arrange, paneIds, removePane, splitPane } from '../src/renderer/src/layout'
import type { HostInput } from '../src/shared/types'

const cipher: Cipher = { available: () => true, encrypt: (t) => Buffer.from(t).toString('hex'), decrypt: (d) => Buffer.from(d, 'hex').toString() }
const dir = () => mkdtempSync(join(tmpdir(), 'daedalus-setup-'))
const input = (over: Partial<HostInput> = {}): HostInput => ({ label: 'web', address: '10.0.0.1', port: 22, username: 'root', auth: 'password', tags: [], ...over })

function sample() {
  const store = new Store(dir(), cipher)
  const gw = store.saveHost(input({ label: 'gw', group: '운영', password: 'pw-secret' }))
  const db = store.saveHost(input({ label: 'db', address: '10.0.0.2', group: '운영', auth: 'key', keyPath: '/Users/me/.ssh/id', jumpHostId: gw.id, tags: ['a'] }))
  const group = store.groups()[0]
  store.saveForward({ label: '', hostId: db.id, type: 'local', bindAddr: '', bindPort: 5432, targetHost: 'localhost', targetPort: 5432 })
  store.saveTopology({
    id: 't1', name: '그림', groupIds: [group.id], updatedAt: 1,
    nodes: [
      { id: 'box', type: 'group', position: { x: 0, y: 0 }, data: { label: 'VPC', color: 'blue', hostGroupId: group.id } },
      { id: 'n1', type: 'host', parentId: 'box', position: { x: 1, y: 1 }, data: { hostId: db.id, label: 'db' } }
    ],
    edges: [{ id: 'e', source: 'n1', target: 'box', sourceHandle: 'right', targetHandle: 'left', data: { label: '', line: 'flow', glow: 'neon', motion: 'pulse', arrow: 'end', path: 'curve', color: 'slate' } }]
  })
  return { store, gw, db, group }
}

test('내보낸 파일에 비밀번호가 없고, 빈 환경에 적용하면 같은 설정이 된다', () => {
  const { store } = sample()
  const text = writeSetup(store.setup(), '/Users/me')
  expect(text).not.toContain('pw-secret')
  expect(text).not.toContain(cipher.encrypt('pw-secret'))
  expect(text).toContain('~/.ssh/id')
  const other = new Store(dir(), cipher)
  other.applySetup(readSetup(text))
  expect(JSON.parse(writeSetup(other.setup(), '/x'))).toEqual({ ...JSON.parse(text), exportedAt: expect.any(String) })
})

test('같은 파일을 다시 적용해도 늘어나지 않고 비밀번호가 남는다', () => {
  const { store, gw } = sample()
  const setup = readSetup(writeSetup(store.setup(), '/x'))
  expect(store.planSetup(setup).counts).toMatchObject({ hosts: { add: 0, update: 2 }, groups: { add: 0, update: 1 } })
  store.applySetup(setup)
  expect(store.hosts()).toHaveLength(2)
  expect(store.secret(gw.id, 'password')).toBe('pw-secret')
})

test('파일이 접속 대상을 바꾸면 저장된 비밀번호를 새 대상으로 보내지 않는다', () => {
  const { store, gw } = sample()
  const setup = readSetup(writeSetup(store.setup(), '/x').replace('"10.0.0.1"', '"6.6.6.6"'))
  store.applySetup(setup)
  expect(store.host(gw.id).address).toBe('6.6.6.6')
  expect(store.secret(gw.id, 'password')).toBeUndefined()
})

test('따로 등록한 같은 호스트와 그룹은 합치고 참조도 옮긴다', () => {
  const { store } = sample()
  const d = dir()
  const mine = new Store(d, cipher)
  const gw = mine.saveHost(input({ label: 'gw', group: '운영', password: 'mine' }))
  const extra = mine.saveHost(input({ label: 'extra', address: '10.9.9.9' }))
  const group = mine.groups()[0]
  mine.applySetup(readSetup(writeSetup(store.setup(), '/x')))
  expect(mine.hosts().map((h) => h.label).sort()).toEqual(['db', 'extra', 'gw'])
  expect(mine.host(extra.id).label).toBe('extra')
  expect(mine.hosts().find((h) => h.label === 'db')!.jumpHostId).toBe(gw.id)
  expect(mine.secret(gw.id, 'password')).toBe('mine')
  expect(mine.groups()).toHaveLength(1)
  expect(mine.topologies()[0].groupIds).toEqual([group.id])
  expect(JSON.parse(readFileSync(join(d, 'daedalus.before-import.json'), 'utf8')).hosts).toHaveLength(2)
})

test('그룹 이름이 바뀐 파일을 적용하면 기존 호스트의 소속도 따라간다', () => {
  const { store, group } = sample()
  const setup = readSetup(writeSetup(store.setup(), '/x').replaceAll('운영', 'prod'))
  const extra = store.saveHost(input({ label: 'extra', address: '1.1.1.1', group: '운영' }))
  store.applySetup(setup)
  expect(store.groups()).toEqual([{ ...group, name: 'prod' }])
  expect(store.host(extra.id).group).toBe('prod')
})

test('잘못된 파일은 아무것도 바꾸지 않고 거절한다', () => {
  const { store, gw, db } = sample()
  const good = JSON.parse(writeSetup(store.setup(), '/x'))
  const bad = (change: (d: any) => void): string => {
    const d = structuredClone(good)
    change(d)
    return JSON.stringify(d)
  }
  expect(() => readSetup('{')).toThrow('JSON')
  expect(() => readSetup('null')).toThrow('내보낸 설정')
  expect(() => readSetup(bad((d) => (d.version = 2)))).toThrow('업데이트')
  expect(() => readSetup(bad((d) => (d.hosts[0].port = 0)))).toThrow('포트')
  expect(() => readSetup(bad((d) => (d.hosts[0].id = '__proto__')))).toThrow('id')
  expect(() => readSetup(bad((d) => (d.hosts[1].jumpHostId = 'none')))).toThrow('점프')
  expect(() => readSetup(bad((d) => (d.topologies[0].nodes[1].parentId = 'none')))).toThrow('묶음')
  expect(() => readSetup(bad((d) => (d.topologies[0].nodes[0].data.label = { a: 1 })))).toThrow('이름')
  expect(() => store.applySetup(readSetup(bad((d) => (d.hosts.find((h: any) => h.id === gw.id).jumpHostId = db.id))))).toThrow('순환')
  expect(store.host(gw.id).jumpHostId).toBeUndefined()
})

test('화면을 나누고 닫으면 남은 화면이 자리를 채운다', () => {
  let l = splitPane('a', 'a', 'row', 'b', 's1')
  l = splitPane(l, 'b', 'col', 'c', 's2')
  expect(paneIds(l)).toEqual(['a', 'b', 'c'])
  expect(arrange(l).panes.get('c')).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 })
  expect(arrange(removePane(l, 'a')!).panes.get('b')).toEqual({ x: 0, y: 0, w: 1, h: 0.5 })
  expect(removePane('a', 'a')).toBeNull()
})

test('메모는 줄바꿈까지 저장되고, 내보내고 가져와도 남는다', () => {
  const store = new Store(dir(), cipher)
  const { id } = store.saveHost(input({ memo: '  담당: 운영팀\n점검: 일요일  ' }))
  expect(store.host(id).memo).toBe('담당: 운영팀\n점검: 일요일')
  expect(readSetup(writeSetup(store.setup(), '/x')).hosts[0].memo).toBe('담당: 운영팀\n점검: 일요일')
  store.setMemo(id, '새 메모 ')
  expect(store.host(id)).toMatchObject({ memo: '새 메모', address: '10.0.0.1' })
  expect(store.host(id).memoColor).toBeUndefined()
  store.setMemo(id, '새 메모', '#12ab34')
  expect(readSetup(writeSetup(store.setup(), '/x')).hosts[0].memoColor).toBe('#12ab34')
  store.saveHost(input({ id, memo: '', memoColor: 'red' }))
  expect(store.host(id)).toMatchObject({ memo: undefined, memoColor: 'red' })
})
