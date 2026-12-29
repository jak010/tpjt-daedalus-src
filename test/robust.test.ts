import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { connect, createServer, type AddressInfo } from 'node:net'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { freePort, hasSshd, keygen, startSshd } from '../e2e/sshd.mjs'
import { Forwards } from '../src/main/forwards'
import { Prompts } from '../src/main/prompts'
import { Sftp } from '../src/main/sftp'
import { Connections } from '../src/main/ssh'
import { Store } from '../src/main/store'
import { Terminals } from '../src/main/terminals'
import type { AppEvent } from '../src/shared/types'

const root = mkdtempSync(join(tmpdir(), 'daedalus-audit-'))
const key = join(root, 'key')

describe.skipIf(!hasSshd)('중단과 부하', () => {
  let server: Awaited<ReturnType<typeof startSshd>>
  beforeAll(async () => {
    keygen(key)
    server = await startSshd(root, 'a', [readFileSync(`${key}.pub`, 'utf8').trim()])
  })
  afterAll(() => server?.stop())

  function env(autoTrust = true) {
    const store = new Store(mkdtempSync(join(root, 'data-')), { available: () => true, encrypt: (t) => t, decrypt: (t) => t })
    const events: AppEvent[] = []
    const emit = (e: AppEvent): void => {
      events.push(e)
      if (autoTrust && e.t === 'prompt') prompts.reply(e.prompt.id, { values: [], remember: false })
    }
    const prompts = new Prompts(emit)
    const conns = new Connections(store, prompts.ask, emit)
    const host = store.saveHost({ label: 'h', address: '127.0.0.1', port: server.port, username: userInfo().username, auth: 'key', keyPath: key, tags: [] })
    return { store, events, emit, prompts, conns, host }
  }
  const settle = () => new Promise((r) => setTimeout(r, 300))
  /** 열린 세션 채널 수. 새는 채널을 찾는다. */
  const channels = (client: unknown): number => Object.keys((client as { _chanMgr: { _channels: object } })._chanMgr._channels).length

  test('느린 수신자에게도 포워딩한 데이터를 끝까지 전달한다', async () => {
    const e = env()
    const payload = Buffer.alloc(8_000_000, 'abcdefg')
    const web = createServer((s) => s.end(payload)).listen(0, '127.0.0.1')
    await vi.waitFor(() => expect(web.address()).toBeTruthy())
    const fw = new Forwards(e.store, e.conns, e.emit)
    const bindPort = await freePort()
    const rule = e.store.saveForward({ label: '', hostId: e.host.id, type: 'local', bindAddr: '127.0.0.1', bindPort, targetHost: '127.0.0.1', targetPort: (web.address() as AddressInfo).port })
    await fw.start(rule.id)
    const got = await new Promise<number>((resolve) => {
      let n = 0
      const c = connect(bindPort, '127.0.0.1')
      c.on('data', (d) => {
        n += d.length
        c.pause()
        setTimeout(() => c.resume(), 3)
      })
      c.on('error', () => {})
      c.on('close', () => resolve(n))
    })
    expect(got).toBe(payload.length)
    fw.stop(rule.id)
    web.close()
  }, 20_000)

  test('한쪽만 닫은 연결도 응답을 받을 수 있다', async () => {
    const e = env()
    const echo = createServer({ allowHalfOpen: true }, (s) => {
      const parts: Buffer[] = []
      s.on('data', (d) => parts.push(d as Buffer))
      s.on('end', () => setTimeout(() => s.end(`got ${Buffer.concat(parts)}`), 100))
    }).listen(0, '127.0.0.1')
    await vi.waitFor(() => expect(echo.address()).toBeTruthy())
    const targetPort = (echo.address() as AddressInfo).port
    const fw = new Forwards(e.store, e.conns, e.emit)
    for (const type of ['local', 'remote'] as const) {
      const bindPort = await freePort()
      const rule = e.store.saveForward({ label: '', hostId: e.host.id, type, bindAddr: '127.0.0.1', bindPort, targetHost: '127.0.0.1', targetPort })
      await fw.start(rule.id)
      const reply = await new Promise<string>((resolve) => {
        let text = ''
        const c = connect({ port: bindPort, host: '127.0.0.1', allowHalfOpen: true }, () => c.end('hi'))
        c.on('data', (d) => (text += d))
        c.on('error', () => {})
        c.on('close', () => resolve(text))
      })
      expect(`${type}: ${reply}`).toBe(`${type}: got hi`)
      fw.stop(rule.id)
    }
    echo.close()
  })

  test('호스트 키를 묻는 도중 취소해도 오류 없이 정리된다', async () => {
    const e = env(false)
    const abort = new AbortController()
    const work = e.conns.acquire(e.host.id, abort.signal)
    await vi.waitFor(() => expect(e.events.some((x) => x.t === 'prompt')).toBe(true))
    abort.abort()
    await expect(work).rejects.toThrow('취소')
    await settle()
    expect(e.conns.states()).toEqual({})
    expect(e.events.some((x) => x.t === 'prompt:cancel')).toBe(true)
  })

  test('여는 도중 닫은 터미널과 SFTP는 채널을 남기지 않는다', async () => {
    const e = env()
    const keep = await e.conns.acquire(e.host.id)
    const terms = new Terminals(e.conns, e.emit)
    const sftp = new Sftp(e.conns, e.emit)
    for (const delay of [0, 1, 3, 6, 10, 20]) {
      const t = terms.open(`t${delay}`, e.host.id, 80, 24).catch(() => {})
      const s = sftp.open(`s${delay}`, e.host.id).catch(() => {})
      await new Promise((r) => setTimeout(r, delay))
      terms.close(`t${delay}`)
      sftp.close(`s${delay}`)
      await Promise.all([t, s])
      sftp.close(`s${delay}`)
    }
    await settle()
    expect(channels(keep.client)).toBe(0)
    keep.release()
    expect(e.conns.states()).toEqual({})
  })

  test('여는 도중 닫은 SFTP는 나중에 되살아나지 않는다', async () => {
    const e = env()
    const keep = await e.conns.acquire(e.host.id)
    const sftp = new Sftp(e.conns, e.emit)
    for (let i = 0; i < 12; i++) {
      const id = `x${i}`
      const work = sftp.open(id, e.host.id).catch(() => {})
      await new Promise((r) => setTimeout(r, i))
      sftp.close(id)
      await work
      expect(() => sftp.list(id, '/')).toThrow('닫혔')
    }
    await settle()
    expect(channels(keep.client)).toBe(0)
    keep.release()
  })

  test('대기 중인 전송을 취소하면 바로 취소로 표시하고 실행하지 않는다', async () => {
    const e = env()
    const sftp = new Sftp(e.conns, e.emit)
    const dest = join(root, 'queued')
    mkdirSync(dest)
    writeFileSync(join(root, 'q1'), Buffer.alloc(50_000_000))
    writeFileSync(join(root, 'q2'), 'x')
    await sftp.open('s', e.host.id)
    sftp.transfer('s', 'download', [join(root, 'q1'), join(root, 'q2')], dest)
    const of = (name: string) => e.events.flatMap((x) => (x.t === 'transfer' && x.transfer.name === name ? [x.transfer] : []))
    sftp.cancel(of('q2')[0].id)
    expect(of('q2').at(-1)!.state).toBe('cancelled')
    await vi.waitFor(() => expect(of('q1').at(-1)!.state).toBe('done'), { timeout: 5000 })
    await settle()
    expect(of('q2').map((t) => t.state)).toEqual(['queued', 'cancelled'])
    sftp.close('s')
  })

  test('켜진 포워딩을 고치면 새 내용으로 다시 켜진다', async () => {
    const e = env()
    const fw = new Forwards(e.store, e.conns, e.emit)
    const [a, b] = [await freePort(), await freePort()]
    const rule = e.store.saveForward({ label: '', hostId: e.host.id, type: 'local', bindAddr: '127.0.0.1', bindPort: a, targetHost: '127.0.0.1', targetPort: 1 })
    await fw.start(rule.id)
    e.store.saveForward({ ...rule, bindPort: b })
    fw.restart(rule.id)
    await vi.waitFor(() => expect(fw.statuses()[0].state).toBe('active'))
    const opens = (port: number) => new Promise<boolean>((r) => connect(port, '127.0.0.1').on('connect', () => r(true)).on('error', () => r(false)))
    expect([await opens(a), await opens(b)]).toEqual([false, true])
    fw.stopAll()
    expect(e.conns.states()).toEqual({})
  })

  test('전송을 취소하면 멈추고 임시 파일을 남기지 않는다', async () => {
    const e = env()
    const sftp = new Sftp(e.conns, e.emit)
    const src = join(root, 'big')
    const dest = join(root, 'got')
    mkdirSync(dest)
    writeFileSync(src, Buffer.alloc(200_000_000))
    await sftp.open('s', e.host.id)
    sftp.transfer('s', 'download', [src], dest)
    const last = () => e.events.filter((x) => x.t === 'transfer').at(-1)!
    await vi.waitFor(() => expect(last().transfer.done).toBeGreaterThan(0), { timeout: 5000, interval: 5 })
    sftp.cancel(last().transfer.id)
    await vi.waitFor(() => expect(last().transfer.state).toBe('cancelled'), { timeout: 5000 })
    const { readdirSync } = await import('node:fs')
    expect(readdirSync(dest)).toEqual([])
    sftp.close('s')
  })
})

test('이전 데이터에서 만든 그룹은 다시 열어도 id가 같다', () => {
  const dir = mkdtempSync(join(root, 'old-'))
  const host = { id: 'h', label: 'h', address: 'a', port: 22, username: 'u', auth: 'auto', group: '운영', tags: [], createdAt: 0 }
  writeFileSync(join(dir, 'daedalus.json'), JSON.stringify({ version: 1, hosts: [host] }))
  const open = () => new Store(dir, { available: () => true, encrypt: (t) => t, decrypt: (t) => t }).groups()
  expect(open()).toEqual(open())
})
