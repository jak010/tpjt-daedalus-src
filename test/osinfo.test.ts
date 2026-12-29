import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { parseOs, parseWindows } from '../src/main/osinfo'
import { Store } from '../src/main/store'
import { osOf, type HostInput } from '../src/shared/types'

test('서버 출력에서 OS 이름을 고른다', () => {
  expect(parseOs('NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 24.04.1 LTS"\nID=ubuntu\nLinux 6.8.0-45-generic\n')).toBe('Ubuntu 24.04.1 LTS')
  expect(parseOs('PRETTY_NAME=Alpine\r\nLinux 6.6.1\r\n')).toBe('Alpine')
  expect(parseOs('ProductName:\t\tmacOS\nProductVersion:\t\t15.1\nBuildVersion:\t24B83\nDarwin 24.1.0\n')).toBe('macOS 15.1')
  expect(parseOs('FreeBSD 14.1-RELEASE\n')).toBe('FreeBSD 14.1-RELEASE')
  expect(parseWindows('\r\nMicrosoft Windows [Version 10.0.20348.2700]\r\n')).toBe('Windows 10.0.20348.2700')
  for (const text of ['', 'This account is restricted.\n', 'PRETTY_NAME=""\n']) expect(parseOs(text)).toBeUndefined()
  expect(parseOs(`PRETTY_NAME="a\x1b[31m${'b'.repeat(200)}"`)).toMatch(/^a \[31mb{1,60}$/)
})

test('직접 적은 OS가 우선하고, 주소가 바뀌면 알아낸 값을 버린다', () => {
  const store = new Store(mkdtempSync(join(tmpdir(), 'daedalus-os-')), { available: () => true, encrypt: (t) => t, decrypt: (t) => t })
  const input: HostInput = { label: 'a', address: 'a', port: 22, username: 'u', auth: 'auto', tags: [] }
  const { id } = store.saveHost(input)
  expect(store.setDetectedOs(id, 'Debian 12')).toBe(true)
  expect(store.setDetectedOs(id, 'Debian 12')).toBe(false)
  expect(osOf(store.saveHost({ ...input, id, label: 'b' }))).toBe('Debian 12')
  expect(osOf(store.saveHost({ ...input, id, os: ' 내 서버 ' }))).toBe('내 서버')
  expect(osOf(store.saveHost({ ...input, id }))).toBe('Debian 12')
  expect(osOf(store.saveHost({ ...input, id, address: 'other' }))).toBeUndefined()
})
