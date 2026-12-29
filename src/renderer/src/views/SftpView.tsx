import { ArrowUp, Download, File, Folder, FolderPlus, Link, Pencil, RefreshCw, Trash2, Unplug, Upload, X } from 'lucide-react'
import { memo, useEffect, useRef, useState, type DragEvent, type ReactNode, type RefObject } from 'react'
import type { FileEntry, Listing } from '../../../shared/types'
import { api, askText, attempt, confirm, onEvent, toast, useApp, usePick } from '../store'

const MIME = 'application/x-daedalus-files'
type Side = 'local' | 'remote'

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let i = -1
  do n /= 1024
  while (++i < units.length - 1 && n >= 1024)
  return `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`
}
const timeFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'short', timeStyle: 'short' })
const formatTime = (ms: number): string => (Number.isFinite(ms) ? timeFormat.format(ms) : '')

export function SftpView() {
  const { hosts } = usePick('hosts')
  const [local, setLocal] = useState<Listing | null>(null)
  const [remote, setRemote] = useState<Listing | null>(null)
  const [picked, setPicked] = useState<Record<Side, Set<string>>>({ local: new Set(), remote: new Set() })
  const [hostId, setHostId] = useState('')
  const [state, setState] = useState<'idle' | 'connecting' | 'open'>('idle')
  const session = useRef('')
  const paths = useRef({ local: '', remote: '' })
  paths.current = { local: local?.path ?? '', remote: remote?.path ?? '' }

  const pick = (side: Side, set: Set<string>): void => setPicked((p) => ({ ...p, [side]: set }))
  /** 폴더를 옮길 때마다 늘어난다. 늦게 도착한 이전 요청의 응답을 버리는 데 쓴다. */
  const visit = useRef({ local: 0, remote: 0 })
  const [shownVisit, setShownVisit] = useState({ local: 0, remote: 0 })
  const load = (side: Side, path?: string): Promise<unknown> => {
    const n = ++visit.current[side]
    const current = (): boolean => visit.current[side] === n
    return attempt((side === 'local' ? api.localList(path) : api.sftpList(session.current, path!)).then(
      (l) => {
        if (!current()) return
        ;(side === 'local' ? setLocal : setRemote)(l)
        pick(side, new Set())
        setShownVisit((v) => ({ ...v, [side]: n }))
      },
      (err) => {
        if (current()) throw err
      }
    ))
  }
  const loadLocal = (path?: string): Promise<unknown> => load('local', path)
  const loadRemote = (path: string): Promise<unknown> => load('remote', path)
  /** 보고 있는 폴더를 선택과 입력을 건드리지 않고 새로 읽는다. */
  const refresh = async (side: Side): Promise<void> => {
    const path = paths.current[side]
    if (!path) return
    const n = visit.current[side]
    const l = await (side === 'local' ? api.localList(path) : api.sftpList(session.current, path)).catch(() => null)
    if (!l || visit.current[side] !== n || paths.current[side] !== path) return
    ;(side === 'local' ? setLocal : setRemote)(l)
    const there = new Set(l.entries.map((e) => e.path))
    setPicked((p) => ({ ...p, [side]: new Set([...p[side]].filter((x) => there.has(x))) }))
  }

  useEffect(() => {
    void loadLocal()
    // 파일 여러 개를 옮길 때 하나 끝날 때마다 목록을 다시 읽지 않도록 모아서 처리한다.
    const timers: Partial<Record<Side, ReturnType<typeof setTimeout>>> = {}
    const off = onEvent((e) => {
      if (e.t === 'sftp:exit' && e.id === session.current) {
        visit.current.remote++
        pick('remote', new Set())
        setState('idle')
        setRemote(null)
        toast(e.error ?? 'SFTP 연결이 종료되었습니다.', true)
      }
      if (e.t === 'transfer' && e.transfer.sessionId === session.current && e.transfer.state === 'done') {
        const side: Side = e.transfer.direction === 'upload' ? 'remote' : 'local'
        const more = useApp.getState().transfers.some((t) => t.state === 'queued' || t.state === 'running')
        if (!more) clearTimeout(timers[side])
        else if (timers[side]) return
        timers[side] = setTimeout(() => {
          timers[side] = undefined
          void refresh(side)
        }, more ? 1000 : 50)
      }
    })
    return () => {
      off()
      for (const t of Object.values(timers)) clearTimeout(t)
    }
  }, [])

  const disconnect = (): void => {
    void api.sftpClose(session.current)
    session.current = ''
    visit.current.remote++
    pick('remote', new Set())
    setRemote(null)
    setState('idle')
  }
  const connect = async (hostId: string): Promise<void> => {
    const id = (session.current = crypto.randomUUID())
    setState('connecting')
    try {
      const listing = await api.sftpOpen(id, hostId)
      if (session.current !== id) return
      setRemote(listing)
      setState('open')
    } catch (err) {
      if (session.current !== id) return
      setState('idle')
      toast((err as Error).message, true)
    }
  }

  const request = useApp((s) => s.sftpRequest)
  useEffect(() => {
    if (!request) return
    useApp.setState({ sftpRequest: null })
    if (state !== 'idle' && hostId === request) return // 이미 연결된 호스트
    void (async () => {
      const busy = useApp.getState().transfers.some((t) => t.sessionId === session.current && (t.state === 'queued' || t.state === 'running'))
      if (busy && !(await confirm('다른 호스트로 바꿀까요?', '진행 중인 전송이 취소됩니다.', '바꾸기'))) return
      if (session.current) disconnect()
      setHostId(request)
      await connect(request)
    })()
  }, [request])

  const send = async (from: Side, files: string[]): Promise<void> => {
    if (state !== 'open' || !local || !remote || !files.length) return
    const target = from === 'local' ? remote : local
    const source = from === 'local' ? local : remote
    const names = source.entries.filter((e) => files.includes(e.path)).map((e) => e.name)
    const clash = target.entries.filter((e) => names.includes(e.name)).map((e) => e.name)
    if (clash.length && !(await confirm(`같은 이름이 ${clash.length}개 있습니다`, `${clash.slice(0, 5).join(', ')}${clash.length > 5 ? ' 등' : ''}을(를) 덮어씁니다. 폴더는 내용을 합칩니다.`, '덮어쓰기'))) return
    await attempt(from === 'local' ? api.sftpUpload(session.current, files, remote.path) : api.sftpDownload(session.current, files, local.path))
  }
  const join = (name: string): string => `${remote!.path.replace(/\/$/, '')}/${name}`
  const validName = (name: string): boolean => !name.includes('/') || (toast('이름에 /를 쓸 수 없습니다.', true), false)

  const makeDir = async (): Promise<void> => {
    const name = await askText('새 폴더', '폴더 이름', '', '만들기')
    if (name && validName(name) && (await attempt(api.sftpMkdir(session.current, join(name))))) await loadRemote(remote!.path)
  }
  const rename = async (): Promise<void> => {
    const entry = remote!.entries.find((e) => picked.remote.has(e.path))!
    const name = await askText('이름 바꾸기', '새 이름', entry.name, '바꾸기')
    if (name && name !== entry.name && validName(name) && (await attempt(api.sftpRename(session.current, entry.path, join(name))))) await loadRemote(remote!.path)
  }
  const remove = async (): Promise<void> => {
    const names = remote!.entries.filter((e) => picked.remote.has(e.path)).map((e) => e.name)
    if (!(await confirm(`서버에서 ${names.length}개 항목을 삭제할까요?`, `${names.slice(0, 5).join(', ')}${names.length > 5 ? ' 등' : ''}. 폴더는 안의 파일까지 삭제되며 되돌릴 수 없습니다.`, '삭제'))) return
    await attempt(api.sftpDelete(session.current, [...picked.remote]), '삭제했습니다.')
    await loadRemote(remote!.path)
  }

  return (
    <div className="sftp">
      <div className="panes">
        <Pane side="local" visit={shownVisit.local} listing={local} picked={picked.local} onPick={(s) => pick('local', s)} onOpen={(p) => void loadLocal(p)} onDropFiles={(f) => void send('remote', f)}
          head={<b>내 컴퓨터</b>}
          actions={<button disabled={state !== 'open' || !picked.local.size} onClick={() => void send('local', [...picked.local])}><Upload size={14} /> 업로드</button>} />
        <Pane side="remote" visit={shownVisit.remote} listing={remote} picked={picked.remote} onPick={(s) => pick('remote', s)} onOpen={(p) => void loadRemote(p)} onDropFiles={(f) => void send('local', f)}
          head={
            <>
              <select aria-label="SFTP로 접속할 호스트" value={hostId} disabled={state !== 'idle'} onChange={(e) => setHostId(e.target.value)}>
                <option value="">호스트 선택</option>
                {hosts.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
              </select>
              {state === 'idle' && <button className="primary" disabled={!hostId} onClick={() => void connect(hostId)}>연결</button>}
              {state === 'connecting' && <button onClick={disconnect}>취소</button>}
              {state === 'open' && <button className="icon" aria-label="SFTP 연결 끊기" title="연결 끊기" onClick={disconnect}><Unplug size={15} /></button>}
            </>
          }
          placeholder={state === 'connecting' ? '연결하는 중…' : '호스트를 선택해 연결하면 파일을 끌어서 주고받을 수 있습니다.'}
          actions={
            <>
              <button className="icon" aria-label="새 폴더" title="새 폴더" disabled={!remote} onClick={() => void makeDir()}><FolderPlus size={15} /></button>
              <button className="icon" aria-label="이름 바꾸기" title="이름 바꾸기" disabled={picked.remote.size !== 1} onClick={() => void rename()}><Pencil size={15} /></button>
              <button className="icon" aria-label="삭제" title="삭제" disabled={!picked.remote.size} onClick={() => void remove()}><Trash2 size={15} /></button>
              <button disabled={!picked.remote.size} onClick={() => void send('remote', [...picked.remote])}><Download size={14} /> 다운로드</button>
            </>
          } />
      </div>
      <Transfers />
    </div>
  )
}

function Transfers() {
  const transfers = useApp((s) => s.transfers)
  const shown = transfers.slice(-50).reverse()
  if (!shown.length) return null
  return (
    <section className="transfers" aria-label="전송 목록">
      <header><b>전송</b><span className="grow" />
        <button className="link" onClick={() => useApp.setState((s) => ({ transfers: s.transfers.filter((t) => t.state === 'queued' || t.state === 'running') }))}>끝난 항목 지우기</button>
      </header>
      <ul>
        {shown.map((t) => (
          <li key={t.id}>
            {t.direction === 'upload' ? <Upload size={14} /> : <Download size={14} />}
            <span className="ellipsis name">{t.name}</span>
            <progress max={t.total || 1} value={t.state === 'done' ? t.total || 1 : t.done} aria-label={`${t.name} 진행률`} />
            <span className={t.state === 'error' ? 'error-text ellipsis status' : 'muted status'}>
              {{ queued: '대기 중', running: `${formatSize(t.done)} / ${formatSize(t.total)}`, done: `완료, ${formatSize(t.total)}`, cancelled: '취소됨', error: t.error }[t.state]}
            </span>
            {(t.state === 'queued' || t.state === 'running') && <button className="icon" aria-label={`${t.name} 전송 취소`} onClick={() => void api.transferCancel(t.id)}><X size={14} /></button>}
          </li>
        ))}
      </ul>
    </section>
  )
}

interface RowActions {
  click(e: React.MouseEvent, i: number, entry: FileEntry): void
  open(entry: FileEntry): void
  pick(entry: FileEntry): void
  drag(e: DragEvent, entry: FileEntry): void
}
/** 파일이 수천 개인 폴더에서 바뀐 줄만 다시 그리도록 분리한다. */
const Row = memo(function Row({ e, i, picked, act }: { e: FileEntry; i: number; picked: boolean; act: RefObject<RowActions> }) {
  return (
    <div
      className="file" role="option" aria-selected={picked} tabIndex={0} draggable
      onClick={(ev) => act.current.click(ev, i, e)}
      onDoubleClick={() => act.current.open(e)}
      onKeyDown={(ev) => ev.key === 'Enter' ? act.current.open(e) : ev.key === ' ' && (ev.preventDefault(), act.current.pick(e))}
      onDragStart={(ev) => act.current.drag(ev, e)}
    >
      {e.kind === 'dir' ? <Folder size={15} className="folder" /> : e.kind === 'link' ? <Link size={15} /> : <File size={15} />}
      <span className="ellipsis name">{e.name}</span>
      <span className="muted num">{e.kind === 'dir' ? '' : formatSize(e.size)}</span>
      <span className="muted num time">{formatTime(e.mtime)}</span>
    </div>
  )
})

function Pane({ side, visit, listing, picked, onPick, onOpen, onDropFiles, head, actions, placeholder }: {
  side: Side
  visit: number
  listing: Listing | null
  picked: Set<string>
  onPick(set: Set<string>): void
  onOpen(path: string): void
  onDropFiles(paths: string[]): void
  head: ReactNode
  actions: ReactNode
  placeholder?: string
}) {
  const [path, setPath] = useState('')
  const [over, setOver] = useState(false)
  const anchor = useRef(0)
  useEffect(() => setPath(listing?.path ?? ''), [listing?.path, visit])

  const click = (e: React.MouseEvent, i: number, entry: FileEntry): void => {
    if (e.shiftKey) onPick(new Set(listing!.entries.slice(Math.min(anchor.current, i), Math.max(anchor.current, i) + 1).map((x) => x.path)))
    else {
      anchor.current = i
      if (!(e.metaKey || e.ctrlKey)) return onPick(new Set([entry.path]))
      const next = new Set(picked)
      if (!next.delete(entry.path)) next.add(entry.path)
      onPick(next)
    }
  }
  const act = useRef<RowActions>(null!)
  act.current = {
    click,
    open: (e) => e.kind === 'dir' && onOpen(e.path),
    pick: (e) => onPick(new Set([e.path])),
    drag: (ev, e) => {
      ev.dataTransfer.setData(`${MIME}-${side}`, JSON.stringify(picked.has(e.path) ? [...picked] : [e.path]))
      ev.dataTransfer.effectAllowed = 'copy'
    }
  }
  // 다른 쪽 창에서 끌어온 파일만 받는다.
  const accepts = (e: DragEvent): boolean => !!listing && e.dataTransfer.types.includes(`${MIME}-${side === 'local' ? 'remote' : 'local'}`)

  return (
    <section
      className={over ? 'pane over' : 'pane'} aria-label={side === 'local' ? '내 컴퓨터' : '서버'}
      onDragOver={(e) => accepts(e) && (e.preventDefault(), setOver(true))}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={(e) => {
        setOver(false)
        if (accepts(e)) onDropFiles(JSON.parse(e.dataTransfer.getData(`${MIME}-${side === 'local' ? 'remote' : 'local'}`)))
      }}
    >
      <header>{head}<span className="grow" />{actions}</header>
      <form className="path" onSubmit={(e) => (e.preventDefault(), onOpen(path))}>
        <button type="button" className="icon" aria-label="상위 폴더" title="상위 폴더" disabled={!listing?.parent} onClick={() => onOpen(listing!.parent!)}><ArrowUp size={15} /></button>
        <input aria-label="경로" spellCheck={false} disabled={!listing} value={path} onChange={(e) => setPath(e.target.value)} />
        <button type="button" className="icon" aria-label="새로고침" title="새로고침" disabled={!listing} onClick={() => onOpen(listing!.path)}><RefreshCw size={14} /></button>
      </form>
      <div className="files" role="listbox" aria-multiselectable aria-label="파일">
        {!listing && <p className="muted center">{placeholder}</p>}
        {listing && !listing.entries.length && <p className="muted center">빈 폴더입니다.</p>}
        {listing?.entries.map((e, i) => <Row key={e.path} e={e} i={i} picked={picked.has(e.path)} act={act} />)}
      </div>
    </section>
  )
}
