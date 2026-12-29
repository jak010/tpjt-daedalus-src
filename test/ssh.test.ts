import { mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync, readdirSync, symlinkSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import ssh2 from 'ssh2'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { freePort, hasSshd, keygen, startSshd } from '../e2e/sshd.mjs'
import { Forwards } from '../src/main/forwards'
import type { PromptRequest } from '../src/main/prompts'
import { Sftp } from '../src/main/sftp'
import { Connections } from '../src/main/ssh'
import { Store } from '../src/main/store'
import { Terminals } from '../src/main/terminals'
import type { AppEvent, HostInput, PromptReply, Transfer } from '../src/shared/types'

const root = mkdtempSync(join(tmpdir(), 'daedalus-ssh-'))
const user = userInfo().username
const ok: PromptReply = { values: [], remember: false }

function env(answer: (r: PromptRequest) => PromptReply | null = () => ok) {
  const store = new Store(mkdtempSync(join(root, 'data-')), {
    available: () => true,
    encrypt: (t) => Buffer.from(t).toString('base64'),
    decrypt: (d) => Buffer.from(d, 'base64').toString()
  })
  const events: AppEvent[] = []
  const prompts: PromptRequest[] = []
  const emit = (e: AppEvent) => void events.push(e)
  const conns = new Connections(store, async (r) => (prompts.push(r), answer(r)), emit)
  const add = (over: Partial<HostInput>) =>
    store.saveHost({ label: 'h', address: '127.0.0.1', port: 22, username: user, auth: 'key', tags: [], ...over })
  return { store, events, prompts, emit, conns, add }
}
const until = (fn: () => unknown) => vi.waitFor(() => { if (!fn()) throw new Error('아직') }, { timeout: 8000, interval: 30 })

describe.skipIf(!hasSshd)('실제 sshd', () => {
  const key = join(root, 'key')
  const locked = join(root, 'locked')
  let a: Awaited<ReturnType<typeof startSshd>>
  let b: typeof a
  beforeAll(async () => {
    keygen(key)
    keygen(locked, 'open sesame')
    const pubs = [key, locked].map((k) => readFileSync(`${k}.pub`, 'utf8').trim())
    a = await startSshd(root, 'a', pubs)
    b = await startSshd(root, 'b', pubs)
  })
  afterAll(() => { a?.stop(); b?.stop() })

  test('점프 호스트를 거쳐 터미널을 열고 입출력한다', async () => {
    const e = env()
    const jump = e.add({ label: 'jump', port: a.port, keyPath: key })
    const host = e.add({ label: 'inner', port: b.port, keyPath: key, jumpHostId: jump.id })
    const terms = new Terminals(e.conns, e.emit)
    await terms.open('t', host.id, 100, 30)
    expect(e.prompts.map((p) => p.kind)).toEqual(['hostkey', 'hostkey'])
    const text = () => Buffer.concat(e.events.flatMap((x) => (x.t === 'term:data' ? [x.data] : []))).toString()
    terms.write('t', 'stty size; echo "port=${SSH_CONNECTION##* }"\n')
    await until(() => text().includes(`port=${b.port}`) && /30 100/.test(text()))
    terms.write('t', 'exit\n')
    await until(() => e.events.some((x) => x.t === 'term:exit' && !x.error))
    await until(() => Object.keys(e.conns.states()).length === 0) // 점프 연결까지 정리된다
  })

  test('호스트 키가 바뀌면 이전 지문과 함께 경고하고, 거절하면 접속하지 않는다', async () => {
    let accept = true
    const e = env(() => (accept ? ok : null))
    const host = e.add({ port: a.port, keyPath: key })
    ;(await e.conns.acquire(host.id)).release()
    const [known] = e.store.knownHosts()
    e.store.trustHost({ ...known, key: 'other', fingerprint: 'SHA256:old' })
    accept = false
    await expect(e.conns.acquire(host.id)).rejects.toThrow('신뢰하지 않아')
    expect(e.prompts.at(-1)).toMatchObject({ kind: 'hostkey', previous: 'SHA256:old' })
    expect(e.store.knownHosts()[0].key).toBe('other')
  })

  test('암호가 걸린 키는 암호를 묻고, 기억하도록 하면 다음에는 묻지 않는다', async () => {
    const answers = ['wrong', 'open sesame']
    const e = env((r) => (r.kind === 'input' ? { values: [answers.shift()!], remember: true } : ok))
    const host = e.add({ port: a.port, keyPath: locked })
    ;(await e.conns.acquire(host.id)).release()
    expect(answers).toEqual([])
    const asked = e.prompts.length
    ;(await e.conns.acquire(host.id)).release()
    expect(e.prompts.length).toBe(asked)
  })

  test('연결 하나를 나눠 쓰되 8개를 넘으면 새 연결을 만든다', async () => {
    const e = env()
    const host = e.add({ port: a.port, keyPath: key })
    const leases = []
    for (let i = 0; i < 9; i++) leases.push(await e.conns.acquire(host.id))
    expect(new Set(leases.map((l) => l.client)).size).toBe(2)
    leases.forEach((l) => l.release())
    expect(e.conns.states()).toEqual({})
  })

  test('SFTP로 폴더를 왕복 전송하고 이름 변경과 삭제를 한다', async () => {
    const e = env()
    const host = e.add({ port: a.port, keyPath: key })
    const sftp = new Sftp(e.conns, e.emit)
    const src = join(root, '소스 폴더')
    const remote = join(root, 'remote')
    const back = join(root, 'back')
    for (const d of [src, join(src, 'sub'), remote, back]) mkdirSync(d)
    const big = randomBytes(3_000_000)
    writeFileSync(join(src, 'big.bin'), big)
    writeFileSync(join(src, 'sub', 'empty'), '')
    symlinkSync(src, join(src, 'loop'))
    const finished = (n: number) => until(() => {
      const last = new Map<string, Transfer>()
      for (const x of e.events) if (x.t === 'transfer') last.set(x.transfer.id, x.transfer)
      const bad = [...last.values()].find((t) => t.state === 'error')
      if (bad) throw new Error(bad.error)
      return [...last.values()].filter((t) => t.state === 'done').length === n
    })

    await sftp.open('s', host.id)
    sftp.transfer('s', 'upload', [src], remote)
    await finished(1)
    expect(readFileSync(join(remote, '소스 폴더', 'big.bin')).equals(big)).toBe(true)
    sftp.transfer('s', 'download', [join(remote, '소스 폴더')], back)
    await finished(2)
    expect(readFileSync(join(back, '소스 폴더', 'big.bin')).equals(big)).toBe(true)
    expect(readdirSync(join(back, '소스 폴더')).sort()).toEqual(['big.bin', 'sub'])
    expect(existsSync(join(back, '소스 폴더', 'sub', 'empty'))).toBe(true)

    await sftp.mkdir('s', join(remote, 'x'))
    await sftp.rename('s', join(remote, 'x'), join(remote, 'y'))
    symlinkSync(back, join(remote, 'y', 'link'))
    await sftp.delete('s', [join(remote, 'y'), join(remote, '소스 폴더')])
    expect((await sftp.list('s', remote)).entries).toEqual([])
    expect(existsSync(join(back, '소스 폴더', 'big.bin'))).toBe(true) // 링크 대상은 지우지 않는다
    await expect(sftp.list('s', join(root, 'nope'))).rejects.toThrow('없습니다')
    sftp.close('s')
    await until(() => Object.keys(e.conns.states()).length === 0)
  })

  test('로컬/원격 포트 포워딩을 켜고 끈다', async () => {
    const e = env()
    const host = e.add({ port: a.port, keyPath: key })
    const web = createServer((_q, r) => r.end('hello tunnel')).listen(0, '127.0.0.1')
    await until(() => web.address())
    const targetPort = (web.address() as AddressInfo).port
    const fw = new Forwards(e.store, e.conns, e.emit)
    for (const type of ['local', 'remote'] as const) {
      const bindPort = await freePort()
      const rule = e.store.saveForward({ label: '', hostId: host.id, type, bindAddr: '127.0.0.1', bindPort, targetHost: '127.0.0.1', targetPort })
      await fw.start(rule.id)
      expect(fw.statuses().find((s) => s.id === rule.id)).toEqual({ id: rule.id, state: 'active' })
      const get = () => fetch(`http://127.0.0.1:${bindPort}`, { headers: { connection: 'close' } }).then((r) => r.text())
      expect(await get()).toBe('hello tunnel')
      fw.stop(rule.id)
      await vi.waitFor(() => expect(get()).rejects.toThrow())
    }
    expect(e.conns.states()).toEqual({})
    const busy = e.store.saveForward({ label: '', hostId: host.id, type: 'local', bindAddr: '127.0.0.1', bindPort: targetPort, targetHost: 'x', targetPort: 1 })
    await fw.start(busy.id)
    expect(fw.statuses().find((s) => s.id === busy.id)).toMatchObject({ state: 'error', error: '이미 사용 중인 포트입니다.' })
    web.close()
  })
})

describe('비밀번호 인증', () => {
  const servers: ssh2.Server[] = []
  afterAll(() => servers.forEach((s) => s.close()))
  async function server(method: 'password' | 'keyboard-interactive') {
    const s = new ssh2.Server({ hostKeys: [ssh2.utils.generateKeyPairSync('ed25519').private] }, (c) => {
      c.on('error', () => {})
      c.on('authentication', (ctx) => {
        if (ctx.method === 'password' && method === 'password' && ctx.password === 'pw') return ctx.accept()
        if (ctx.method === 'keyboard-interactive' && method === ctx.method)
          return ctx.prompt([{ prompt: 'Password: ', echo: false }], (r) => (r[0] === 'pw' ? ctx.accept() : ctx.reject([method])))
        ctx.reject([method])
      })
    })
    servers.push(s)
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
    return (s.address() as AddressInfo).port
  }

  test.each(['password', 'keyboard-interactive'] as const)('%s: 저장된 비밀번호로 접속한다', async (m) => {
    const e = env()
    const host = e.add({ port: await server(m), auth: 'password', password: 'pw' })
    ;(await e.conns.acquire(host.id)).release()
    expect(e.prompts.map((p) => p.kind)).toEqual(['hostkey'])
    expect(e.store.hosts()[0].lastConnectedAt).toBeTypeOf('number')
  })

  test('저장된 비밀번호가 틀리면 다시 묻고, 성공한 것만 기억한다', async () => {
    const answers = ['nope', 'pw']
    const e = env((r) => (r.kind === 'input' ? { values: [answers.shift()!], remember: true } : ok))
    const host = e.add({ port: await server('password'), auth: 'password', password: 'old' })
    ;(await e.conns.acquire(host.id)).release()
    expect(e.store.secret(host.id, 'password')).toBe('pw')
  })

  test('입력을 취소하면 접속을 중단하고 상태를 정리한다', async () => {
    const e = env((r) => (r.kind === 'input' ? null : ok))
    const host = e.add({ port: await server('password'), auth: 'password' })
    await expect(e.conns.acquire(host.id)).rejects.toThrow('인증을 취소')
    expect(e.conns.states()).toEqual({})
  })

  test('접속 도중 중단하면 대기 중인 연결을 정리한다', async () => {
    const e = env()
    const never = new Connections(e.store, () => new Promise(() => {}), e.emit)
    const host = e.add({ port: await server('password'), auth: 'password' })
    const abort = new AbortController()
    const work = never.acquire(host.id, abort.signal)
    setTimeout(() => abort.abort(), 200)
    await expect(work).rejects.toThrow('취소')
    expect(never.states()).toEqual({})
  })

  test('없는 포트는 이해하기 쉬운 오류로 알린다', async () => {
    const e = env()
    const host = e.add({ port: await freePort(), auth: 'password' })
    await expect(e.conns.acquire(host.id)).rejects.toThrow('거부했습니다')
  })
})
