import type { ClientChannel } from 'ssh2'
import type { AppEvent } from '../shared/types'
import { friendlyError, type Connections, type Lease } from './ssh'

/** 렌더러가 아직 그리지 못한 데이터가 이만큼 쌓이면 서버 출력을 잠시 멈춘다. */
const HIGH_WATER = 1024 * 1024
const LOW_WATER = 256 * 1024

interface Session {
  abort: AbortController
  lease?: Lease
  stream?: ClientChannel
  cols: number
  rows: number
  pending: number
}

export class Terminals {
  private sessions = new Map<string, Session>()
  constructor(private conns: Connections, private emit: (event: AppEvent) => void) {}

  async open(id: string, hostId: string, cols: number, rows: number): Promise<void> {
    const s: Session = { abort: new AbortController(), cols, rows, pending: 0 }
    this.sessions.set(id, s)
    try {
      s.lease = await this.conns.acquire(hostId, s.abort.signal)
      const stream = await new Promise<ClientChannel>((resolve, reject) =>
        s.lease!.client.shell({ term: 'xterm-256color', cols: s.cols, rows: s.rows }, (err, ch) => (err ? reject(err) : resolve(ch)))
      )
      if (s.abort.signal.aborted) {
        stream.on('error', () => {})
        stream.close() // 여는 도중 닫은 탭의 채널이 공유 연결에 남지 않게 한다.
        throw new Error('접속을 취소했습니다.')
      }
      s.stream = stream
      stream.setWindow(s.rows, s.cols, 0, 0) // 접속하는 동안 창 크기가 바뀌었을 수 있다.
      const onData = (data: Buffer): void => {
        s.pending += data.length
        if (s.pending > HIGH_WATER) stream.pause()
        this.emit({ t: 'term:data', id, data })
      }
      stream.on('data', onData)
      stream.stderr.on('data', onData)
      let clean = false
      stream.on('exit', () => (clean = true))
      stream.on('error', () => {})
      stream.on('close', () => this.finish(id, s, clean ? undefined : '연결이 끊어졌습니다.'))
      s.lease.onClose(() => this.finish(id, s, '연결이 끊어졌습니다.'))
    } catch (err) {
      s.lease?.release()
      if (this.sessions.get(id) === s) this.sessions.delete(id)
      throw new Error(friendlyError(err))
    }
  }

  private finish(id: string, s: Session, error?: string): void {
    if (this.sessions.get(id) !== s) return
    this.sessions.delete(id)
    s.lease?.release()
    this.emit({ t: 'term:exit', id, error })
  }

  write(id: string, data: string): void {
    this.sessions.get(id)?.stream?.write(data)
  }
  resize(id: string, cols: number, rows: number): void {
    const s = this.sessions.get(id)
    if (!s) return
    s.cols = cols
    s.rows = rows
    s.stream?.setWindow(rows, cols, 0, 0)
  }
  ack(id: string, bytes: number): void {
    const s = this.sessions.get(id)
    if (!s) return
    s.pending -= bytes
    if (s.pending < LOW_WATER) s.stream?.resume()
  }
  close(id: string): void {
    const s = this.sessions.get(id)
    if (!s) return
    this.sessions.delete(id)
    s.abort.abort()
    s.stream?.close()
    s.lease?.release()
  }
  closeAll(): void {
    for (const id of [...this.sessions.keys()]) this.close(id)
  }
}
