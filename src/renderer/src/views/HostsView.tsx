import { Download, FolderSync, KeyRound, Pencil, Plus, RefreshCw, Search, SquareTerminal } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { osOf, type ConfigCandidate, type HostInput, type HostView, type Topology } from '../../../shared/types'
import { api, attempt, checkHealth, confirm, openSftp, openTerminal, reloadHosts, setHealthOn, toast, useApp, usePick } from '../store'
import { colorHex } from '../colors'
import { byArea, type Area } from '../topology/graph'
import { Drawer, Field, Modal, Segmented, StatusDot, StatusText } from '../ui'

export const byGroup = (hosts: HostView[]): [string, HostView[]][] => {
  const map = new Map<string, HostView[]>()
  for (const h of [...hosts].sort((a, b) => a.label.localeCompare(b.label))) map.set(h.group ?? '', [...(map.get(h.group ?? '') ?? []), h])
  return [...map].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
}
export const matchHost = (h: HostView, query: string): boolean => {
  const q = query.trim().toLowerCase()
  return !q || [h.label, h.address, h.username, h.group ?? '', osOf(h) ?? '', ...h.tags].some((t) => t.toLowerCase().includes(q))
}

function HealthControl() {
  const { healthOn, healthBusy } = usePick('healthOn', 'healthBusy')
  return (
    <div className="health">
      <label className="check" title="1분마다 각 호스트의 SSH 포트가 응답하는지 확인합니다"><input type="checkbox" checked={healthOn} onChange={(e) => setHealthOn(e.target.checked)} /> 상태 확인</label>
      <button className={healthBusy ? 'icon busy' : 'icon'} data-tip="지금 확인" aria-label="지금 상태 확인" disabled={!healthOn || healthBusy} onClick={() => void checkHealth()}><RefreshCw size={14} /></button>
    </div>
  )
}

/** 토폴로지에서 묶은 상자와 같은 이름과 색으로 호스트를 감싼다. */
export function AreaBox({ area, children }: { area?: Area; children: ReactNode }) {
  if (!area) return children
  return (
    <div className="area" role="group" aria-label={area.label} style={{ '--c': colorHex(area.color ?? 'slate') } as React.CSSProperties}>
      <h4 className="ellipsis" title="토폴로지에서 묶은 영역">{area.label}</h4>
      {children}
    </div>
  )
}

/** 호스트 목록에서 공통으로 쓰는 버튼. 행의 더블클릭(접속)과 겹치지 않게 한다. */
export function HostActions({ host, onEdit }: { host: HostView; onEdit(): void }) {
  return (
    <div className="host-actions" onDoubleClick={(e) => e.stopPropagation()}>
      <button className="icon" data-tip="편집" aria-label={`${host.label} 편집`} onClick={onEdit}><Pencil size={15} /></button>
      <button className="icon" data-tip="SFTP" aria-label={`${host.label} SFTP`} onClick={() => openSftp(host.id)}><FolderSync size={16} /></button>
      <button className="icon" data-tip="터미널" aria-label={`${host.label} 접속`} onClick={() => openTerminal(host.id)}><SquareTerminal size={16} /></button>
    </div>
  )
}

export function HostsView() {
  const { hosts, groups: hostGroups, topologies } = usePick('hosts', 'groups', 'topologies')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<HostView | 'new' | null>(null)
  const [importing, setImporting] = useState(false)
  const groups = useMemo(() => byGroup(hosts.filter((h) => matchHost(h, query))), [hosts, query])
  const linkedTo = (name: string): Topology[] => {
    const id = hostGroups.find((g) => g.name === name)?.id
    return id ? topologies.filter((t) => t.groupIds?.includes(id)) : []
  }
  const labels = useMemo(() => new Map(hosts.map((h) => [h.id, h.label])), [hosts])

  return (
    <>
      <main className="page">
        <div className="toolbar">
          <label className="search"><Search size={15} /><input placeholder="이름, 주소, 태그로 찾기" aria-label="호스트 찾기" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
          <HealthControl />
          <button onClick={() => setImporting(true)}><Download size={15} /> SSH config 가져오기</button>
          <button className="primary" onClick={() => setEditing('new')}><Plus size={15} /> 호스트 추가</button>
        </div>
        {!hosts.length && (
          <div className="empty">
            <h2>등록된 호스트가 없습니다</h2>
            <p>서버를 직접 추가하거나, 이미 쓰고 있는 ~/.ssh/config에서 가져오세요.</p>
          </div>
        )}
        {!!hosts.length && !groups.length && <p className="muted">"{query}"에 맞는 호스트가 없습니다.</p>}
        {groups.map(([name, list]) => (
          <section key={name}>
            {(name || groups.length > 1) && <h3>{name && <span className="swatch" style={{ background: colorHex(hostGroups.find((g) => g.name === name)?.color ?? 'slate') }} />} {name || '그룹 없음'} <span className="count">{list.length}</span></h3>}
            {byArea(list, linkedTo(name)).map(({ area, hosts: some }) => (
              <AreaBox key={area?.id ?? ''} area={area}>
                <div className="cards">
                  {some.map((h) => (
                    <article key={h.id} className="card" onDoubleClick={() => openTerminal(h.id)}>
                      <div className="card-main">
                        <div className="card-title"><StatusDot hostId={h.id} /><b className="ellipsis">{h.label}</b><StatusText hostId={h.id} /></div>
                        <code className="ellipsis">{h.username}@{h.address}{h.port !== 22 && `:${h.port}`}</code>
                        {osOf(h) && <span className="os ellipsis" title={osOf(h)}>{osOf(h)}</span>}
                        {(h.jumpHostId || !!h.tags.length) && (
                          <div className="tags">
                            {h.jumpHostId && <span className="tag via">{labels.get(h.jumpHostId)} 경유</span>}
                            {h.tags.map((t) => <span key={t} className="tag">{t}</span>)}
                          </div>
                        )}
                      </div>
                      <div className="card-actions">
                        <HostActions host={h} onEdit={() => setEditing(h)} />
                      </div>
                    </article>
                  ))}
                </div>
              </AreaBox>
            ))}
          </section>
        ))}
      </main>
      {editing && <HostForm key={editing === 'new' ? 'new' : editing.id} host={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </>
  )
}

export function HostForm({ host, onClose }: { host?: HostView; onClose(): void }) {
  const { hosts, groups: hostGroups, canStoreSecrets, topologies, forwards } = usePick('hosts', 'groups', 'canStoreSecrets', 'topologies', 'forwards')
  const [f, setF] = useState({
    label: host?.label ?? '', address: host?.address ?? '', port: String(host?.port ?? 22), username: host?.username ?? '',
    auth: host?.auth ?? ('auto' as const), keyPath: host?.keyPath ?? '', jumpHostId: host?.jumpHostId ?? '',
    group: host?.group ?? '', tags: host?.tags.join(', ') ?? '', os: host?.os ?? ''
  } as { label: string; address: string; port: string; username: string; auth: HostView['auth']; keyPath: string; jumpHostId: string; group: string; tags: string; os: string })
  const [secret, setSecret] = useState('')
  const [clear, setClear] = useState(false)
  const [error, setError] = useState('')
  const put = (patch: Partial<typeof f>): void => setF({ ...f, ...patch })

  const kind = f.auth === 'key' ? 'passphrase' : 'password'
  const saved = !clear && (kind === 'password' ? host?.hasPassword : host?.hasPassphrase)

  const save = async (connect: boolean): Promise<void> => {
    const input: HostInput = {
      id: host?.id, label: f.label, address: f.address, port: Number(f.port), username: f.username, auth: f.auth,
      keyPath: f.keyPath, jumpHostId: f.jumpHostId || undefined, group: f.group, tags: f.tags.split(','), os: f.os,
      ...(f.auth !== 'auto' && (secret || clear) ? { [kind]: secret || null } : {})
    }
    try {
      const result = await api.hostSave(input)
      await reloadHosts()
      onClose()
      void checkHealth([result.id])
      if (connect) openTerminal(result.id)
    } catch (err) {
      setError((err as Error).message)
    }
  }
  const remove = async (): Promise<void> => {
    const maps = topologies.filter((t) => t.nodes.some((n) => n.type === 'host' && n.data.hostId === host!.id)).length
    const rules = forwards.filter((x) => x.hostId === host!.id).length
    const effects = [rules && `포트 포워딩 규칙 ${rules}개도 함께 삭제됩니다.`, maps && `토폴로지 ${maps}개에는 "삭제된 호스트"로 남습니다.`].filter(Boolean)
    if (!(await confirm(`"${host!.label}" 호스트를 삭제할까요?`, ['저장된 접속 정보가 지워지며 되돌릴 수 없습니다.', ...effects].join(' '), '삭제'))) return
    if (!(await attempt(api.hostDelete(host!.id), '호스트를 삭제했습니다.'))) return
    useApp.setState((s) => ({ forwards: s.forwards.filter((x) => x.hostId !== host!.id) }))
    await reloadHosts()
    onClose()
  }

  return (
    <Drawer title={host ? '호스트 편집' : '호스트 추가'} onClose={onClose}>
      <form className="drawer-body" onSubmit={(e) => (e.preventDefault(), void save(false))}>
        <Field label="주소"><input autoFocus={!host} spellCheck={false} placeholder="10.0.0.5 또는 server.example.com" value={f.address} onChange={(e) => put({ address: e.target.value })} /></Field>
        <div className="row">
          <Field label="사용자 이름"><input spellCheck={false} value={f.username} onChange={(e) => put({ username: e.target.value })} /></Field>
          <div className="narrow"><Field label="포트"><input inputMode="numeric" value={f.port} onChange={(e) => put({ port: e.target.value })} /></Field></div>
        </div>
        <Field label="표시 이름" hint="비워 두면 주소를 사용합니다."><input value={f.label} onChange={(e) => put({ label: e.target.value })} /></Field>

        <div className="field"><span>인증 방식</span>
          <Segmented label="인증 방식" value={f.auth} onChange={(auth) => (put({ auth }), setSecret(''), setClear(false))} options={[['auto', '자동'], ['password', '비밀번호'], ['key', '개인 키']]} />
          {f.auth === 'auto' && <small>SSH 에이전트와 ~/.ssh의 기본 키를 차례로 시도하고, 필요하면 비밀번호를 묻습니다.</small>}
        </div>
        {f.auth === 'key' && (
          <div className="row">
            <Field label="개인 키 파일"><input spellCheck={false} placeholder="~/.ssh/id_ed25519" value={f.keyPath} onChange={(e) => put({ keyPath: e.target.value })} /></Field>
            <button type="button" className="align-end" onClick={() => void api.pickKeyFile().then((p) => p && put({ keyPath: p }))}><KeyRound size={14} /> 찾기</button>
          </div>
        )}
        {f.auth !== 'auto' && (
          <>
            <Field label={kind === 'password' ? '비밀번호' : '개인 키 암호'} hint={canStoreSecrets ? '운영체제 키체인으로 암호화해 저장합니다. 비워 두면 접속할 때 묻습니다.' : '이 시스템에는 안전한 저장소가 없어 접속할 때마다 묻습니다.'}>
              <input type="password" disabled={!canStoreSecrets} placeholder={saved ? '저장됨. 바꾸려면 새로 입력' : ''} value={secret} onChange={(e) => setSecret(e.target.value)} />
            </Field>
            {saved && <button type="button" className="link" onClick={() => setClear(true)}>저장된 값 지우기</button>}
          </>
        )}
        <Field label="점프 호스트" hint="선택한 호스트를 거쳐 접속합니다.">
          <select value={f.jumpHostId} onChange={(e) => put({ jumpHostId: e.target.value })}>
            <option value="">사용 안 함</option>
            {hosts.filter((h) => h.id !== host?.id).map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
          </select>
        </Field>
        <Field label="그룹" hint="없는 이름을 쓰면 새 그룹이 만들어집니다."><input list="host-groups" value={f.group} onChange={(e) => put({ group: e.target.value })} /></Field>
        <datalist id="host-groups">{hostGroups.map((g) => <option key={g.id} value={g.name} />)}</datalist>
        <Field label="OS" hint="비워 두면 접속할 때 서버에서 알아내 채웁니다."><input value={f.os} placeholder={host?.osDetected ?? '예: Ubuntu 24.04 LTS'} onChange={(e) => put({ os: e.target.value })} /></Field>
        <Field label="태그" hint="쉼표로 구분합니다."><input value={f.tags} onChange={(e) => put({ tags: e.target.value })} /></Field>

        {error && <p className="error-text" role="alert">{error}</p>}
        <footer>
          {host && <button type="button" className="danger ghost" onClick={() => void remove()}>삭제</button>}
          <span className="grow" />
          <button>저장</button>
          <button type="button" className="primary" onClick={() => void save(true)}>저장 후 접속</button>
        </footer>
      </form>
    </Drawer>
  )
}

function ImportDialog({ onClose }: { onClose(): void }) {
  const [list, setList] = useState<ConfigCandidate[] | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  useEffect(() => {
    api.configScan().then(
      (found) => (setList(found), setPicked(new Set(found.filter((c) => !c.exists).map((c) => c.alias)))),
      (err: Error) => (toast(err.message, true), onClose())
    )
  }, [])
  const toggle = (alias: string): void => {
    const next = new Set(picked)
    if (!next.delete(alias)) next.add(alias)
    setPicked(next)
  }
  const run = async (): Promise<void> => {
    let count = 0
    const ok = await attempt(api.configImport([...picked]).then((n) => (count = n)))
    await reloadHosts()
    if (ok) (toast(`호스트 ${count}개를 가져왔습니다.`), onClose(), void checkHealth())
  }
  return (
    <Modal title="~/.ssh/config에서 가져오기" onClose={onClose} wide>
      {list?.length === 0 && <p>가져올 호스트가 없습니다. 파일이 없거나 Host 항목이 비어 있습니다.</p>}
      {!!list?.length && (
        <>
          <p>ProxyJump로 지정된 점프 호스트는 선택하지 않아도 함께 등록됩니다. 설정 파일은 바꾸지 않습니다.</p>
          <ul className="import-list">
            {list.map((c) => (
              <li key={c.alias}>
                <label className="check">
                  <input type="checkbox" disabled={c.exists} checked={picked.has(c.alias)} onChange={() => toggle(c.alias)} />
                  <b className="ellipsis">{c.alias}</b>
                  <code className="ellipsis">{c.username}@{c.address}:{c.port}</code>
                  <span className="muted">{c.exists ? '이미 등록됨' : c.jumps.length ? `${c.jumps.join(', ')} 경유` : ''}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      <footer>
        <button onClick={onClose}>{list?.length ? '취소' : '닫기'}</button>
        {!!list?.length && <button className="primary" disabled={!picked.size} onClick={() => void run()}>{picked.size}개 가져오기</button>}
      </footer>
    </Modal>
  )
}
