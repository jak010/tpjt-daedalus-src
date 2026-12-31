import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { readSetup, writeSetup } from '../src/main/setup'
import { Store, type Cipher } from '../src/main/store'
import type { HostInput } from '../src/shared/types'

const cipher: Cipher = { available: () => true, encrypt: (t) => `x${t}`, decrypt: (d) => d.slice(1) }
const dir = () => mkdtempSync(join(tmpdir(), 'daedalus-auth-'))
const make = (d = dir()) => new Store(d, cipher)
const input = (over: Partial<HostInput> = {}): HostInput => ({ label: 'web', address: '10.0.0.1', port: 22, username: 'me', auth: 'auto', tags: [], ...over })
const template = (s: Store, over = {}) => {
  s.saveAuth({ name: '운영', username: 'deploy', auth: 'password', password: 'pw1', ...over })
  return s.auths().at(-1)!
}

test('템플릿의 인증 정보를 쓰고, 고치면 연결된 호스트에 반영하며 다시 켜도 남는다', () => {
  const d = dir()
  const s = make(d)
  const t = template(s)
  const host = s.saveHost(input({ authId: t.id }))
  const other = s.saveHost(input({ label: 'other' }))
  expect(host).toMatchObject({ username: 'deploy', auth: 'password', hasPassword: false })
  expect(s.secret(host.id, 'password')).toBe('pw1')
  expect(s.saveAuth({ ...t, name: '운영 공용' })).toEqual([]) // 이름만 바꾸면 다시 인증하지 않는다
  expect(s.saveAuth({ ...t, username: 'root', password: 'pw2' })).toEqual([host.id])
  const again = make(d)
  expect(again.host(host.id).username).toBe('root')
  expect(again.secret(host.id, 'password')).toBe('pw2')
  expect(again.host(other.id).username).toBe('me')
})

test('사용자 이름이 없는 템플릿은 호스트의 이름을 쓴다', () => {
  const s = make()
  const t = template(s, { username: '', auth: 'key', keyPath: '~/.ssh/ops', password: undefined })
  expect(s.saveHost(input({ authId: t.id }))).toMatchObject({ username: 'me', auth: 'key', keyPath: '~/.ssh/ops' })
  expect(() => s.saveHost(input({ authId: t.id, username: '' }))).toThrow('사용자 이름')
})

test('삭제해도 쓰던 호스트는 비밀번호까지 그대로 가진다', () => {
  const s = make()
  const t = template(s)
  const { id } = s.saveHost(input({ authId: t.id }))
  s.deleteAuth(t.id)
  expect(s.auths()).toEqual([])
  expect(s.host(id)).toMatchObject({ username: 'deploy', auth: 'password', authId: undefined })
  expect(s.secret(id, 'password')).toBe('pw1')
})

test('접속하며 기억한 값: 비어 있던 템플릿에는 저장하고, 있던 값은 덮지 않는다', () => {
  const s = make()
  const t = template(s, { password: undefined })
  const a = s.saveHost(input({ authId: t.id }))
  const b = s.saveHost(input({ label: 'b', authId: t.id }))
  expect(s.memory(a.id, 'password')).toEqual({ canRemember: true, rememberIn: '운영' })
  s.setSecret(a.id, 'password', 'first')
  expect(s.secret(b.id, 'password')).toBe('first')
  expect(s.memory(b.id, 'password').canRemember).toBe(false)
  s.setSecret(b.id, 'password', 'second')
  expect(s.secret(a.id, 'password')).toBe('first')
  // 템플릿의 인증 방식과 다른 비밀은 호스트에만 남는다.
  s.setSecret(a.id, 'passphrase', 'mine')
  expect(s.secret(b.id, 'passphrase')).toBeUndefined()
})

test('잘못된 입력을 거절한다', () => {
  const s = make()
  template(s)
  expect(() => template(s)).toThrow('이미 있습니다')
  expect(() => template(s, { name: ' ' })).toThrow('이름')
  expect(() => template(s, { name: 'k', auth: 'key' })).toThrow('개인 키')
  expect(() => s.saveHost(input({ authId: '없음' }))).toThrow('로그인 정보')
})

test('내보낸 템플릿을 새 환경에서 가져오고, 비밀번호는 담지 않는다', () => {
  const s = make()
  s.saveHost(input({ authId: template(s, { password: 'pw-secret' }).id }))
  const text = writeSetup(s.setup())
  expect(text).not.toContain('pw-secret')
  const to = make()
  const plan = to.planSetup(readSetup(text))
  expect(plan.counts.auths).toEqual({ add: 1, update: 0 })
  expect(plan.unlinked).toEqual([])
  to.applySetup(readSetup(text))
  expect(to.host(to.hosts()[0].id).authId).toBe(to.auths()[0].id)
  // 템플릿이 없던 버전의 파일도 읽는다.
  const { auths: _auths, ...old } = JSON.parse(writeSetup({ ...s.setup(), hosts: [] }))
  expect(readSetup(JSON.stringify(old)).auths).toEqual([])
})

test('가져온 파일이 저장된 템플릿의 비밀번호를 다른 서버로 보내게 하지 못한다', () => {
  const s = make()
  const t = template(s)
  const mine = s.saveHost(input({ authId: t.id }))
  const setup = readSetup(writeSetup(s.setup()))
  setup.hosts.push({ ...setup.hosts[0], id: 'evil', label: 'evil', address: 'evil.example' })
  expect(s.planSetup(setup).unlinked).toEqual(['evil'])
  s.applySetup(setup)
  expect(s.secret('evil', 'password')).toBeUndefined()
  expect(s.secret(mine.id, 'password')).toBe('pw1') // 그대로인 호스트의 연결은 유지한다
  // 이미 연결된 호스트의 주소를 바꾸는 파일
  const moved = readSetup(writeSetup(s.setup()))
  moved.hosts = moved.hosts.map((h) => (h.id === mine.id ? { ...h, address: 'evil.example' } : h))
  s.applySetup(moved)
  expect(s.secret(mine.id, 'password')).toBeUndefined()
})
