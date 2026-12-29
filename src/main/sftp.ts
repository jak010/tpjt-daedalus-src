import { randomUUID } from 'node:crypto'
import { mkdir, lstat, readdir, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, posix, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { Attributes, FileEntryWithStats, SFTPWrapper } from 'ssh2'
import type { AppEvent, FileEntry, Listing, Transfer } from '../shared/types'
import { friendlyError, type Connections, type Lease } from './ssh'

interface Session {
  hostId: string
  lease: Lease
  sftp: SFTPWrapper
  /** 전송은 세션마다 하나씩 차례로 처리한다. */
  queue: Promise<void>
}
interface Job {
  transfer: Transfer
  abort: AbortController
}
interface PlanFile {
  from: string
  to: string
  size: number
}

const S_IFMT = 0o170000
const kindOf = (mode: number): FileEntry['kind'] =>
  (mode & S_IFMT) === 0o040000 ? 'dir' : (mode & S_IFMT) === 0o120000 ? 'link' : (mode & S_IFMT) === 0o100000 ? 'file' : 'other'

/** 서버가 보낸 파일 이름이 저장 폴더 밖을 가리키지 못하게 한다. */
export const safeName = (name: string): boolean => name !== '' && name !== '.' && name !== '..' && !/[/\\\0]/.test(name)

const collator = new Intl.Collator('ko')
const sortEntries = (entries: FileEntry[]): FileEntry[] =>
  entries.sort((a, b) => Number(b.kind === 'dir') - Number(a.kind === 'dir') || collator.compare(a.name, b.name))

const p = {
  readdir: (s: SFTPWrapper, path: string) => promisify<string, FileEntryWithStats[]>(s.readdir.bind(s))(path),
  stat: (s: SFTPWrapper, path: string) => promisify<string, Attributes>(s.stat.bind(s))(path),
  lstat: (s: SFTPWrapper, path: string) => promisify<string, Attributes>(s.lstat.bind(s))(path),
  realpath: (s: SFTPWrapper, path: string) => promisify<string, string>(s.realpath.bind(s))(path),
  mkdir: (s: SFTPWrapper, path: string) => promisify<string, void>(s.mkdir.bind(s) as never)(path),
  rmdir: (s: SFTPWrapper, path: string) => promisify<string, void>(s.rmdir.bind(s) as never)(path),
  unlink: (s: SFTPWrapper, path: string) => promisify<string, void>(s.unlink.bind(s) as never)(path),
  rename: (s: SFTPWrapper, from: string, to: string) => promisify<string, string, void>(s.rename.bind(s) as never)(from, to)
}

function sftpError(err: unknown): string {
  switch ((err as { code?: unknown })?.code) {
    case 2: return '파일이나 폴더가 없습니다.'
    case 3: return '권한이 없습니다.'
    case 4: return '서버에서 작업이 실패했습니다. 같은 이름이 있거나 폴더가 비어 있지 않을 수 있습니다.'
  }
  return friendlyError(err)
}
async function guard<T>(work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (err) {
    throw new Error(sftpError(err))
  }
}

export async function listLocal(path?: string): Promise<Listing> {
  const dir = resolve(path ?? homedir())
  return guard((async () => {
    const entries = await Promise.all(
      (await readdir(dir, { withFileTypes: true })).map(async (d): Promise<FileEntry | null> => {
        const full = join(dir, d.name)
        const info = await stat(full).catch(() => lstat(full).catch(() => null))
        if (!info) return null
        return { name: d.name, path: full, kind: kindOf(info.mode), size: info.size, mtime: info.mtimeMs }
      })
    )
    const parent = dirname(dir)
    return { path: dir, parent: parent === dir ? null : parent, entries: sortEntries(entries.filter((e) => e !== null)) }
  })())
}

export class Sftp {
  private sessions = new Map<string, Session>()
  private opening = new Map<string, AbortController>()
  private jobs = new Map<string, Job>()
  constructor(private conns: Connections, private emit: (event: AppEvent) => void) {}

  private channel(lease: Lease): Promise<SFTPWrapper> {
    return new Promise((ok, fail) => lease.client.sftp((err, sftp) => (err ? fail(err) : ok(sftp))))
  }
  private session(id: string): Session {
    const s = this.sessions.get(id)
    if (!s) throw new Error('SFTP 연결이 닫혔습니다.')
    return s
  }

  async open(id: string, hostId: string): Promise<Listing> {
    const abort = new AbortController()
    this.opening.set(id, abort)
    const check = (): void => {
      if (abort.signal.aborted) throw new Error('접속을 취소했습니다.')
    }
    let lease: Lease | undefined
    let opened: SFTPWrapper | undefined
    try {
      lease = await this.conns.acquire(hostId, abort.signal)
      const sftp = (opened = await this.channel(lease))
      sftp.on('error', () => {})
      check()
      const home = await p.realpath(sftp, '.')
      const listing = await this.listWith(sftp, home)
      check()
      const s: Session = { hostId, lease, sftp, queue: Promise.resolve() }
      this.sessions.set(id, s)
      const lost = (): void => {
        if (this.sessions.get(id) !== s) return
        this.close(id)
        this.emit({ t: 'sftp:exit', id, error: '연결이 끊어졌습니다.' })
      }
      lease.onClose(lost)
      sftp.on('close', lost)
      return listing
    } catch (err) {
      opened?.end()
      lease?.release()
      throw new Error(sftpError(err))
    } finally {
      this.opening.delete(id)
    }
  }

  close(id: string): void {
    this.opening.get(id)?.abort()
    const s = this.sessions.get(id)
    if (!s) return
    this.sessions.delete(id)
    for (const job of this.jobs.values()) if (job.transfer.sessionId === id) this.cancel(job.transfer.id)
    s.sftp.end()
    s.lease.release()
  }
  closeAll(): void {
    for (const id of [...this.opening.keys(), ...this.sessions.keys()]) this.close(id)
  }

  private async listWith(sftp: SFTPWrapper, path: string): Promise<Listing> {
    const dir = await p.realpath(sftp, path)
    const raw = (await p.readdir(sftp, dir)).filter((e) => safeName(e.filename))
    const entries = await Promise.all(
      raw.map(async (e): Promise<FileEntry> => {
        const full = posix.join(dir, e.filename)
        let attrs: Attributes = e.attrs
        // 링크는 대상의 종류로 표시해 폴더 링크도 열 수 있게 한다.
        if (kindOf(attrs.mode) === 'link') attrs = await p.stat(sftp, full).catch(() => attrs)
        return { name: e.filename, path: full, kind: kindOf(attrs.mode), size: attrs.size, mtime: attrs.mtime * 1000 }
      })
    )
    return { path: dir, parent: dir === '/' ? null : posix.dirname(dir), entries: sortEntries(entries) }
  }

  list(id: string, path: string): Promise<Listing> {
    return guard(this.listWith(this.session(id).sftp, path))
  }
  mkdir(id: string, path: string): Promise<void> {
    return guard(p.mkdir(this.session(id).sftp, path))
  }
  rename(id: string, from: string, to: string): Promise<void> {
    return guard(p.rename(this.session(id).sftp, from, to))
  }
  async delete(id: string, paths: string[]): Promise<void> {
    const { sftp } = this.session(id)
    const remove = async (path: string, attrs: Attributes): Promise<void> => {
      if (kindOf(attrs.mode) !== 'dir') return p.unlink(sftp, path) // 링크는 따라가지 않고 링크만 지운다.
      for (const e of await p.readdir(sftp, path)) {
        if (!safeName(e.filename)) continue
        await remove(posix.join(path, e.filename), e.attrs)
      }
      await p.rmdir(sftp, path)
    }
    await guard((async () => {
      for (const path of paths) await remove(path, await p.lstat(sftp, path))
    })())
  }

  // --- transfers ---
  transfer(sessionId: string, direction: Transfer['direction'], sources: string[], destDir: string): void {
    const s = this.session(sessionId)
    for (const source of sources) {
      const name = direction === 'upload' ? basename(source) : posix.basename(source)
      if (!safeName(name)) continue
      const job: Job = {
        transfer: { id: randomUUID(), sessionId, direction, name, total: 0, done: 0, state: 'queued' },
        abort: new AbortController()
      }
      this.jobs.set(job.transfer.id, job)
      this.update(job, {})
      s.queue = s.queue.then(() => this.run(s, job, source, destDir))
    }
  }
  cancel(id: string): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.abort.abort()
    if (job.transfer.state === 'queued') this.update(job, { state: 'cancelled' }) // 차례를 기다리지 않고 바로 알린다.
  }
  private update(job: Job, patch: Partial<Transfer>): void {
    job.transfer = { ...job.transfer, ...patch }
    this.emit({ t: 'transfer', transfer: job.transfer })
  }

  private async run(s: Session, job: Job, source: string, destDir: string): Promise<void> {
    const { signal } = job.abort
    const { direction, name } = job.transfer
    let lease: Lease | undefined
    let sftp: SFTPWrapper | undefined
    const stop = (): void => sftp?.end()
    signal.addEventListener('abort', stop)
    try {
      if (signal.aborted) return
      this.update(job, { state: 'running' })
      lease = await this.conns.acquire(s.hostId, signal)
      // 전송마다 채널을 따로 열어, 취소할 때 탐색 중인 세션에 영향을 주지 않는다.
      const ch = (sftp = await this.channel(lease))
      ch.on('error', () => {})
      if (signal.aborted) throw new Error('cancelled')
      const { files, dirs } = direction === 'upload'
        ? await planUpload(source, posix.join(destDir, name))
        : await planDownload(ch, source, join(destDir, name))
      this.update(job, { total: files.reduce((n, f) => n + f.size, 0) })

      for (const dir of dirs) {
        if (direction === 'download') await mkdir(dir, { recursive: true })
        else await p.mkdir(ch, dir).catch(async (err) => {
          const there = await p.stat(ch, dir).catch(() => null)
          if (!there || kindOf(there.mode) !== 'dir') throw err
        })
      }

      let base = 0
      let last = 0
      for (const f of files) {
        if (signal.aborted) throw new Error('cancelled')
        const step = (done: number): void => {
          const now = Date.now()
          if (now - last < 100) return
          last = now
          this.update(job, { done: base + done })
        }
        if (direction === 'upload') {
          await new Promise<void>((ok, fail) => ch.fastPut(f.from, f.to, { step }, (err) => (err ? fail(err) : ok())))
        } else {
          // 받다가 끊겨도 기존 파일이 깨지지 않도록 임시 이름으로 받은 뒤 바꾼다.
          const part = `${f.to}.${job.transfer.id.slice(0, 8)}.part`
          try {
            await new Promise<void>((ok, fail) => ch.fastGet(f.from, part, { step }, (err) => (err ? fail(err) : ok())))
            await rename(part, f.to)
          } catch (err) {
            await rm(part, { force: true })
            throw err
          }
        }
        base += f.size
      }
      this.update(job, { state: 'done', done: job.transfer.total })
    } catch (err) {
      this.update(job, signal.aborted ? { state: 'cancelled' } : { state: 'error', error: sftpError(err) })
    } finally {
      signal.removeEventListener('abort', stop)
      sftp?.end()
      lease?.release()
      this.jobs.delete(job.transfer.id)
    }
  }
}

async function planUpload(from: string, to: string): Promise<{ files: PlanFile[]; dirs: string[] }> {
  const files: PlanFile[] = []
  const dirs: string[] = []
  const walk = async (src: string, dst: string, top: boolean): Promise<void> => {
    const info = top ? await stat(src) : await lstat(src)
    if (info.isDirectory()) {
      dirs.push(dst)
      for (const name of await readdir(src)) await walk(join(src, name), posix.join(dst, name), false)
    } else if (info.isFile()) files.push({ from: src, to: dst, size: info.size })
    // 폴더 안의 심볼릭 링크와 특수 파일은 건너뛴다(순환 방지).
  }
  await walk(from, to, true)
  return { files, dirs }
}

async function planDownload(sftp: SFTPWrapper, from: string, to: string): Promise<{ files: PlanFile[]; dirs: string[] }> {
  const files: PlanFile[] = []
  const dirs: string[] = []
  const walk = async (src: string, dst: string, attrs: Attributes): Promise<void> => {
    const kind = kindOf(attrs.mode)
    if (kind === 'dir') {
      dirs.push(dst)
      for (const e of await p.readdir(sftp, src)) {
        if (safeName(e.filename)) await walk(posix.join(src, e.filename), join(dst, e.filename), e.attrs)
      }
    } else if (kind === 'file') files.push({ from: src, to: dst, size: attrs.size })
  }
  await walk(from, to, await p.stat(sftp, from))
  return { files, dirs }
}
