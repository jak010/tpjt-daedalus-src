import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { importConfig, scanConfig } from '../src/main/sshconfig'
import type { Host, HostInput } from '../src/shared/types'

function setup(config: string, extra: Record<string, string> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'thirdeye-cfg-'))
  mkdirSync(join(home, '.ssh'))
  writeFileSync(join(home, '.ssh/config'), config)
  for (const [name, text] of Object.entries(extra)) writeFileSync(join(home, '.ssh', name), text)
  const candidates = scanConfig(join(home, '.ssh/config'), home)
  const hosts: Host[] = []
  const run = (selected: string[]) =>
    importConfig(candidates, selected, () => hosts, (h: HostInput) => {
      const host = { ...h, id: `id-${hosts.length}`, createdAt: 0 } as Host
      hosts.push(host)
      return host
    })
  return { candidates, hosts, run }
}

test('와일드카드, 우선순위, Include, 따옴표를 처리한다', () => {
  const { candidates } = setup(
    `Include extra\nHost web\n  HostName 10.0.0.5\n  Port=2222\n  IdentityFile "~/.ssh/my key"\n# comment\nHost * !db\n  User deploy\n  Port 22\nMatch host foo\n  User evil\n`,
    { extra: 'Host db\n  HostName db.internal\n  User postgres # 주석\n' }
  )
  expect(candidates.map((c) => c.alias).sort()).toEqual(['db', 'web'])
  expect(candidates.find((c) => c.alias === 'web')).toMatchObject({
    address: '10.0.0.5', port: 2222, username: 'deploy', keyPath: '~/.ssh/my key'
  })
  expect(candidates.find((c) => c.alias === 'db')).toMatchObject({ address: 'db.internal', username: 'postgres', port: 22 })
})

test('ProxyJump로 쓰인 호스트를 함께 등록하고 연결한다', () => {
  const { hosts, run } = setup(
    `Host bastion\n  HostName b.example.com\nHost app\n  ProxyJump bastion\nHost deep\n  ProxyJump bastion,ops@10.0.0.9:2200\n`
  )
  expect(run(['app', 'deep'])).toBe(4)
  const by = (l: string) => hosts.find((h) => h.label.startsWith(l))!
  expect(by('app').jumpHostId).toBe(by('bastion').id)
  const mid = hosts.find((h) => h.address === '10.0.0.9')!
  expect(mid).toMatchObject({ username: 'ops', port: 2200, jumpHostId: by('bastion').id })
  expect(by('deep').jumpHostId).toBe(mid.id)
  expect(run(['app'])).toBe(0)
})

test('순환하는 ProxyJump는 오류로 알린다', () => {
  const { run } = setup('Host a\n  ProxyJump b\nHost b\n  ProxyJump a\n')
  expect(() => run(['a'])).toThrow('순환')
})
