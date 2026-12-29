import { Pencil, Play, Plus, Square } from 'lucide-react'
import { useState } from 'react'
import type { Forward } from '../../../shared/types'
import { api, attempt, confirm, useApp, usePick } from '../store'
import { Drawer, Field, Segmented } from '../ui'

const STATE = { stopped: '꺼짐', starting: '켜는 중', active: '켜짐', error: '오류' }

export function ForwardsView() {
  const { forwards, forwardStatus, hosts } = usePick('forwards', 'forwardStatus', 'hosts')
  const [editing, setEditing] = useState<Forward | 'new' | null>(null)
  return (
    <>
      <main className="page">
        <div className="toolbar">
          <h1>포트 포워딩</h1><span className="grow" />
          <button className="primary" disabled={!hosts.length} onClick={() => setEditing('new')}><Plus size={15} /> 규칙 추가</button>
        </div>
        {!forwards.length && (
          <div className="empty">
            <h2>포워딩 규칙이 없습니다</h2>
            <p>{hosts.length ? '서버 안쪽의 DB나 웹 서비스를 내 컴퓨터의 포트로 연결할 수 있습니다.' : '먼저 호스트를 추가하세요.'}</p>
          </div>
        )}
        <ul className="rows">
          {forwards.map((f) => {
            const s = forwardStatus[f.id] ?? { id: f.id, state: 'stopped' as const }
            const on = s.state === 'active' || s.state === 'starting'
            const host = hosts.find((h) => h.id === f.hostId)?.label
            return (
              <li key={f.id}>
                <span className={`dot ${s.state === 'active' ? 'connected' : s.state === 'starting' ? 'connecting' : s.state === 'error' ? 'failed' : 'idle'}`} />
                <div className="grow">
                  <b>{f.label}</b>
                  <div className="route">
                    <code>{f.type === 'local' ? '내 컴퓨터' : host} {f.bindAddr}:{f.bindPort}</code> → <span>{host} 경유</span> → <code>{f.targetHost}:{f.targetPort}</code>
                  </div>
                  {s.error && <div className="error-text">{s.error}</div>}
                </div>
                <span className="muted">{STATE[s.state]}</span>
                <button className="icon" aria-label={`${f.label} 편집`} title="편집" onClick={() => setEditing(f)}><Pencil size={15} /></button>
                <button onClick={() => void attempt(on ? api.forwardStop(f.id) : api.forwardStart(f.id))}>
                  {on ? <><Square size={13} /> 끄기</> : <><Play size={13} /> 켜기</>}
                </button>
              </li>
            )
          })}
        </ul>
      </main>
      {editing && <ForwardForm key={editing === 'new' ? 'new' : editing.id} rule={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function ForwardForm({ rule, onClose }: { rule?: Forward; onClose(): void }) {
  const hosts = useApp((s) => s.hosts)
  const [f, setF] = useState({
    label: rule?.label ?? '', hostId: rule?.hostId ?? hosts[0].id, type: rule?.type ?? ('local' as Forward['type']),
    bindAddr: rule?.bindAddr ?? '127.0.0.1', bindPort: String(rule?.bindPort ?? ''), targetHost: rule?.targetHost ?? '127.0.0.1', targetPort: String(rule?.targetPort ?? '')
  })
  const [error, setError] = useState('')
  const put = (patch: Partial<typeof f>): void => setF({ ...f, ...patch })
  const local = f.type === 'local'
  const exposed = !['127.0.0.1', 'localhost', '::1', ''].includes(f.bindAddr.trim())

  const save = async (): Promise<void> => {
    try {
      const saved = await api.forwardSave({ ...f, id: rule?.id, bindPort: Number(f.bindPort), targetPort: Number(f.targetPort) })
      useApp.setState((s) => ({ forwards: rule ? s.forwards.map((x) => (x.id === saved.id ? saved : x)) : [...s.forwards, saved] }))
      onClose()
    } catch (err) {
      setError((err as Error).message)
    }
  }
  const remove = async (): Promise<void> => {
    if (!(await confirm(`"${rule!.label}" 규칙을 삭제할까요?`, '켜져 있다면 연결도 끊어집니다.', '삭제'))) return
    if (!(await attempt(api.forwardDelete(rule!.id)))) return
    useApp.setState((s) => ({ forwards: s.forwards.filter((x) => x.id !== rule!.id) }))
    onClose()
  }
  return (
    <Drawer title={rule ? '규칙 편집' : '규칙 추가'} onClose={onClose}>
      <form className="drawer-body" onSubmit={(e) => (e.preventDefault(), void save())}>
        <div className="field"><span>방향</span>
          <Segmented label="방향" value={f.type} onChange={(type) => put({ type })} options={[['local', '로컬'], ['remote', '원격']]} />
          <small>{local ? '내 컴퓨터의 포트로 들어온 연결을 서버를 거쳐 대상에 전달합니다.' : '서버의 포트로 들어온 연결을 내 컴퓨터를 거쳐 대상에 전달합니다.'}</small>
        </div>
        <Field label="이름"><input value={f.label} onChange={(e) => put({ label: e.target.value })} /></Field>
        <Field label="경유할 호스트"><select value={f.hostId} onChange={(e) => put({ hostId: e.target.value })}>{hosts.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}</select></Field>
        <div className="row">
          <Field label={local ? '내 컴퓨터 주소' : '서버 쪽 주소'}><input spellCheck={false} value={f.bindAddr} onChange={(e) => put({ bindAddr: e.target.value })} /></Field>
          <div className="narrow"><Field label="포트"><input inputMode="numeric" value={f.bindPort} onChange={(e) => put({ bindPort: e.target.value })} /></Field></div>
        </div>
        {exposed && <p className="warn-text">이 주소로 열면 같은 네트워크의 다른 컴퓨터도 접속할 수 있습니다.</p>}
        <div className="row">
          <Field label="대상 주소"><input spellCheck={false} value={f.targetHost} onChange={(e) => put({ targetHost: e.target.value })} /></Field>
          <div className="narrow"><Field label="포트"><input inputMode="numeric" value={f.targetPort} onChange={(e) => put({ targetPort: e.target.value })} /></Field></div>
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
        <footer>
          {rule && <button type="button" className="danger ghost" onClick={() => void remove()}>삭제</button>}
          <span className="grow" /><button className="primary">저장</button>
        </footer>
      </form>
    </Drawer>
  )
}
