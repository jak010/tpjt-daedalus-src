import { ArrowDownUp, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Download, FileDown, FileUp, FolderSync, Pencil, Plus, RefreshCw, Search, SquareTerminal, Tag } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode, useRef } from 'react'
import { flushSync } from 'react-dom'
import { hostAddress, osOf, type ConfigCandidate, type HostInput, type HostView, type SetupPreview, type Color } from '../../../shared/types'
import { api, attempt, checkHealth, confirm, openSftp, openTerminal, reloadHosts, reloadSetup, setHealthOn, toast, useApp, usePick } from '../store'
import { colorHex, customColors, MemoColor, memoStyle } from '../colors'
import { byGroup } from '../order'
import { authText, AuthFields, AuthSelect, secretInput, type AuthFieldsValue } from './AuthsView'
import { groupAreas, UNASSIGNED, type Area } from '../topology/graph'
import { dragItem, dropItem, Grip, OrderMenu, type Sortable } from './Sortable'
import { Drawer, Field, MemoToggle, Modal, Popover, StatusDot } from '../ui'

export const matchHost = (h: HostView, query: string): boolean => {
  const q = query.trim().toLowerCase()
  return !q || [h.label, h.address, h.username, h.group ?? '', osOf(h) ?? '', h.memo ?? '', ...h.tags].some((t) => t.toLowerCase().includes(q))
}

/** 쓰고 있는 태그를 눌러 호스트를 거른다. 여러 개를 고르면 모두 가진 호스트만 남는다. */
export function TagFilter({ tags, picked, found, onChange }: { tags: string[]; picked: string[]; /** 지금 조건에 맞는 호스트. 태그마다 더 골랐을 때 남을 수를 보여준다. */ found: HostView[]; onChange(picked: string[]): void }) {
  if (!tags.length) return null
  return (
    <div className="tag-filter" role="group" aria-label="태그로 거르기">
      <Tag size={14} aria-hidden />
      {tags.map((t) => {
        const on = picked.includes(t)
        const count = found.filter((h) => h.tags.includes(t)).length
        return <button key={t} type="button" aria-pressed={on} disabled={!on && !count} onClick={() => onChange(on ? picked.filter((x) => x !== t) : [...picked, t])}>{t} <span className="count">{count}</span></button>
      })}
      {!!picked.length && <button type="button" className="link" onClick={() => onChange([])}>선택 해제</button>}
    </div>
  )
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
export function AreaBox({ area, count, children }: { area?: Area; /** 카드로 늘어놓을 때 담긴 호스트 수. 상자가 차지할 칸 수를 정한다. */ count?: number; children: ReactNode }) {
  if (!area) return children
  return (
    <div className={area === UNASSIGNED ? 'area rest' : 'area'} role="group" aria-label={area.label} style={{ '--c': colorHex(area.color ?? 'slate'), '--n': count } as React.CSSProperties}>
      <h4 className="ellipsis" title={area === UNASSIGNED ? '토폴로지에서 아직 묶지 않은 호스트' : '토폴로지에서 묶은 영역'}>{area.label}</h4>
      {children}
    </div>
  )
}

/** 편집창을 여닫아 목록의 배치가 바뀌어도 그 호스트가 보던 자리에 그대로 있게 한다. 편집창에 가려지면 가려진 만큼만 민다. */
export function holdHost(id: string | undefined, change: () => void): void {
  const find = (): Element | null => (id ? document.querySelector(`.page [data-host-id="${CSS.escape(id)}"]`) : null)
  const before = find()?.getBoundingClientRect().top
  flushSync(change)
  const el = find()
  const page = el?.closest('.page')
  if (!el || !page || before === undefined) return
  page.scrollTop += el.getBoundingClientRect().top - before
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: still ? 'auto' : 'smooth' })
}

/** 묶음 상자와 묶이지 않은 카드를 한 격자에 놓아, 상자 옆에 남는 칸을 뒤의 것으로 채운다. */
function Board({ areas, card }: { areas: { area?: Area; hosts: HostView[] }[]; card(h: HostView, siblings: HostView[], area?: Area): ReactNode }) {
  return (
    <div className={areas.some((a) => a.area) ? 'cards board' : 'cards'}>
      {areas.map(({ area, hosts }) => area
        ? <AreaBox key={area.id} area={area} count={hosts.length}><div className="cards">{hosts.map((h) => card(h, hosts, area))}</div></AreaBox>
        : hosts.map((h) => card(h, hosts)))}
    </div>
  )
}

export const Tags = ({ tags }: { tags: string[] }) => <span className="tag-line" role="group" aria-label="태그">{tags.map((t) => <span key={t} className="tag">{t}</span>)}</span>

/** 목록의 OS와 경유 호스트. 값이 없어도 칸을 남겨 다른 호스트와 열이 맞게 한다. */
export const HostOs = ({ host }: { host: HostView }) => <span className="os">{osOf(host)}</span>
export const HostVia = ({ label }: { label?: string }) => <span className="via-slot">{label && <span className="tag via">{label} 경유</span>}</span>

/** 카드에 보이는 호스트 정보. 라벨을 제목으로 두고, 나머지는 접속 정보부터 모든 카드가 같은 순서로 보여주며, 값이 없으면 줄표로 표시한다. */
function HostInfo({ host }: { host: HostView }) {
  const os = osOf(host)
  const { auths, hostMemo } = usePick('auths', 'hostMemo')
  const none = <span className="none" aria-label="없음">–</span>
  return (
    <dl className="card-info">
      <dt>접속</dt><dd>{hostAddress(host)}</dd>
      <dt>인증</dt><dd title={host.auth === 'key' ? host.keyPath : undefined}>{authText(host, auths)}{host.auth === 'password' && ` · ${host.username} / ${host.passwordHint ?? '접속할 때 입력'}`}</dd>
      <dt>OS</dt><dd className={os && 'os'}>{os || none}</dd>
      {hostMemo && <div className="memo"><dt>메모</dt><dd style={memoStyle(host.memoColor)}>{host.memo || none}</dd></div>}
    </dl>
  )
}

/** 호스트 목록에서 공통으로 쓰는 버튼. 행의 더블클릭(접속)과 겹치지 않게 한다. */
export function HostActions({ host, editing, sort, onEdit }: { host: HostView; editing: boolean; sort?: Sortable; onEdit(): void }) {
  const manual = useApp((s) => s.order) === 'manual'
  return (
    <div className="host-actions" onDoubleClick={(e) => e.stopPropagation()}>
      <button className="icon" data-tip={editing ? '편집 닫기' : '편집'} aria-label={`${host.label} 편집`} aria-pressed={editing} onClick={onEdit}><Pencil size={15} /></button>
      <button className="icon" data-tip="SFTP" aria-label={`${host.label} SFTP`} onClick={() => openSftp(host.id)}><FolderSync size={16} /></button>
      <button className="icon" data-tip="터미널" aria-label={`${host.label} 접속`} onClick={() => openTerminal(host.id)}><SquareTerminal size={16} /></button>
      {/* 옮길 수 없는 호스트도 버튼 자리를 비워 두어 열이 어긋나지 않게 한다. */}
      {sort ? <Grip item={sort} label={host.label} /> : manual && <span className="grip-space" />}
    </div>
  )
}

/** 접어 둔 그룹의 id. 그룹 없음은 빈 문자열이다. */
const loadFolded = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem('foldedHostGroups') ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

export function HostsView() {
  const { hosts, groups: hostGroups, topologies, order } = usePick('hosts', 'groups', 'topologies', 'order')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<HostView | 'new' | null>(null)
  const editingId = editing && editing !== 'new' ? editing.id : undefined
  const [pickedTags, setPickedTags] = useState<string[]>([])
  const tags = useMemo(() => [...new Set(hosts.flatMap((h) => h.tags))].sort((a, b) => a.localeCompare(b, 'ko')), [hosts])
  // 고른 뒤에 없어진 태그는 조건에서 뺀다.
  const picked = useMemo(() => pickedTags.filter((t) => tags.includes(t)), [pickedTags, tags])
  const found = useMemo(() => hosts.filter((h) => matchHost(h, query) && picked.every((t) => h.tags.includes(t))), [hosts, query, picked])
  const groups = useMemo(() => byGroup(found, hostGroups, order), [found, hostGroups, order])
  const manual = order === 'manual'
  const colorOf = (name: string): string => colorHex(hostGroups.find((g) => g.name === name)?.color ?? 'slate')
  const areasOf = (name: string, list: HostView[]): ReturnType<typeof groupAreas> =>
    groupAreas(list, hosts.filter((h) => (h.group ?? '') === name), topologies, hostGroups.find((g) => g.name === name)?.id)
  const labels = useMemo(() => new Map(hosts.map((h) => [h.id, h.label])), [hosts])

  const [folded, setFolded] = useState(loadFolded)
  useEffect(() => localStorage.setItem('foldedHostGroups', JSON.stringify([...folded])), [folded])
  const idOf = (name: string): string => hostGroups.find((g) => g.name === name)?.id ?? name
  // 찾는 동안에는 결과가 숨지 않게 모두 펼쳐 보인다.
  const searching = !!query.trim() || !!picked.length
  const titled = groups.length > 1 || !!groups[0]?.[0]
  const allFolded = groups.every(([name]) => folded.has(idOf(name)))
  const toggle = (id: string): void => {
    const next = new Set(folded)
    if (!next.delete(id)) next.add(id)
    setFolded(next)
  }
  // 접어 둔 그룹에 새 호스트가 들어오면 펼쳐서 보여준다.
  const known = useRef(new Set(hosts.map((h) => h.id)))
  useEffect(() => {
    const added = hosts.filter((h) => !known.current.has(h.id)).map((h) => idOf(h.group ?? ''))
    known.current = new Set(hosts.map((h) => h.id))
    if (added.length) setFolded((now) => new Set([...now].filter((id) => !added.includes(id))))
  }, [hosts])

  return (
    <>
      <main className={editing ? 'page beside' : 'page'}>
        <div className="toolbar">
          <label className="search"><Search size={15} /><input placeholder="이름, 주소, 태그, 메모로 찾기" aria-label="호스트 찾기" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
          {titled && !searching && (
            <button className="square" data-tip={allFolded ? '모두 펼치기' : '모두 접기'} aria-label={allFolded ? '모두 펼치기' : '모두 접기'}
              onClick={() => setFolded(new Set(allFolded ? [] : groups.map(([name]) => idOf(name))))}>
              {allFolded ? <ChevronsUpDown size={16} /> : <ChevronsDownUp size={16} />}
            </button>
          )}
          {!!hosts.length && <MemoToggle where="hostMemo" className="square" />}
          {hosts.length > 1 && <OrderMenu />}
          <HealthControl />
          <TransferMenu />
          <button className="primary" onClick={() => setEditing('new')}><Plus size={15} /> 호스트 추가</button>
        </div>
        <TagFilter tags={tags} picked={picked} found={found} onChange={setPickedTags} />
        {!hosts.length && (
          <div className="empty">
            <h2>등록된 호스트가 없습니다</h2>
            <p>서버를 직접 추가하거나, 이미 쓰고 있는 ~/.ssh/config나 다른 환경에서 내보낸 설정 파일에서 가져오세요.</p>
          </div>
        )}
        {!!hosts.length && !groups.length && <p className="muted">{[query.trim() && `"${query}"`, picked.length && `태그 ${picked.join(', ')}`].filter(Boolean).join(', ')}에 맞는 호스트가 없습니다.</p>}
        {groups.map(([name, list]) => {
          const id = idOf(name)
          const isOpen = !titled || searching || !folded.has(id)
          const named = groups.flatMap(([n]) => (n ? [idOf(n)] : []))
          const sort: Sortable | undefined = manual && name && named.length > 1 ? { kind: 'groups', id, scope: '', siblings: named } : undefined
          return (
          <section key={name} {...dropItem(sort, 'y')}>
            {titled && (
              <h3 className="sort-head" {...dragItem(sort)}>
                <button className="fold-toggle host-fold" aria-expanded={isOpen} disabled={searching} onClick={() => toggle(id)}>
                  <ChevronRight size={15} className="chevron" />
                  {name && <span className="swatch" style={{ background: colorOf(name) }} />}
                  <span className="ellipsis">{name || '그룹 없음'}</span> <span className="count">{list.length}</span>
                </button>
                <Grip item={sort} label={`${name} 그룹`} />
              </h3>
            )}
            {isOpen && <Board areas={areasOf(name, list)} card={(h, siblings, area) => {
              const place: Sortable | undefined = manual && siblings.length > 1 ? { kind: 'hosts', id: h.id, scope: `${id}/${area?.id ?? ''}`, siblings: siblings.map((x) => x.id) } : undefined
              return (
              <article key={h.id} {...dragItem(place)} {...dropItem(place, 'x')} className="card" data-host-id={h.id} aria-current={h.id === editingId || undefined} onDoubleClick={() => openTerminal(h.id)}>
                <div className="card-head">
                  <HostActions host={h} sort={place} editing={h.id === editingId} onEdit={() => holdHost(h.id, () => setEditing(h.id === editingId ? null : h))} />
                  <div className="card-title"><StatusDot hostId={h.id} /><b>{h.label}</b></div>
                </div>
                <HostInfo host={h} />
                {(h.jumpHostId || !!h.tags.length) && <div className="card-chips"><HostVia label={h.jumpHostId && labels.get(h.jumpHostId)} /><Tags tags={h.tags} /></div>}
              </article>
              )
            }} />}
          </section>
          )
        })}
      </main>
      {editing && <HostForm key={editing === 'new' ? 'new' : editing.id} host={editing === 'new' ? undefined : editing} onClose={() => holdHost(editingId, () => setEditing(null))} />}
    </>
  )
}

export function HostForm({ host, onClose }: { host?: HostView; onClose(): void }) {
  const { hosts, groups: hostGroups, auths, topologies, forwards } = usePick('hosts', 'groups', 'auths', 'topologies', 'forwards')
  const [f, setF] = useState({
    label: host?.label ?? '', address: host?.address ?? '', port: String(host?.port ?? 22), username: host?.username ?? '',
    auth: host?.auth ?? ('auto' as const), keyPath: host?.keyPath ?? '', secret: '', clear: false, authId: host?.authId ?? '', jumpHostId: host?.jumpHostId ?? '',
    group: host?.group ?? '', tags: host?.tags.join(', ') ?? '', os: host?.os ?? '', memo: host?.memo ?? '', memoColor: host?.memoColor
  } as AuthFieldsValue & { label: string; address: string; port: string; username: string; authId: string; jumpHostId: string; group: string; tags: string; os: string; memo: string; memoColor?: Color })
  const [error, setError] = useState('')
  const put = (patch: Partial<typeof f>): void => setF({ ...f, ...patch })

  const template = auths.find((a) => a.id === f.authId)

  const save = async (connect: boolean): Promise<void> => {
    const input: HostInput = {
      id: host?.id, label: f.label, address: f.address, port: Number(f.port), username: f.username, auth: f.auth,
      keyPath: f.keyPath, authId: template?.id, jumpHostId: f.jumpHostId || undefined, group: f.group, tags: f.tags.split(','), os: f.os, memo: f.memo, memoColor: f.memoColor,
      ...(template ? {} : secretInput(f))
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
    <Drawer title={host ? '호스트 편집' : '호스트 추가'} subject={host && <><b>{host.label}</b><code>{hostAddress(host)}</code></>} onClose={onClose}>
      <form className="drawer-body" onSubmit={(e) => (e.preventDefault(), void save(false))}>
        <fieldset>
          <legend>서버</legend>
          <div className="row">
            <Field label="주소"><input autoFocus={!host} spellCheck={false} placeholder="10.0.0.5 또는 도메인" value={f.address} onChange={(e) => put({ address: e.target.value })} /></Field>
            <div className="narrow"><Field label="포트"><input inputMode="numeric" value={f.port} onChange={(e) => put({ port: e.target.value })} /></Field></div>
          </div>
          <Field label="점프 호스트" hint="선택한 호스트를 거쳐 접속합니다.">
            <select value={f.jumpHostId} onChange={(e) => put({ jumpHostId: e.target.value })}>
              <option value="">사용 안 함</option>
              {hosts.filter((h) => h.id !== host?.id).map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
            </select>
          </Field>
        </fieldset>
        <fieldset>
          <legend>로그인</legend>
          <AuthSelect value={f.authId} onChange={(authId) => put({ authId })} />
          <Field label="사용자 이름"><input spellCheck={false} disabled={!!template?.username} title={template?.username && '로그인 정보에서 정한 이름입니다'} value={template?.username ?? f.username} onChange={(e) => put({ username: e.target.value })} /></Field>
          {!template && <AuthFields value={f} stored={host} onChange={put} />}
        </fieldset>
        <fieldset>
          <legend>표시와 분류</legend>
          <Field label="라벨" hint="비워 두면 주소를 사용합니다."><input value={f.label} onChange={(e) => put({ label: e.target.value })} /></Field>
          <Field label="그룹" hint="없는 이름을 쓰면 새 그룹이 만들어집니다."><input list="host-groups" value={f.group} onChange={(e) => put({ group: e.target.value })} /></Field>
          <datalist id="host-groups">{hostGroups.map((g) => <option key={g.id} value={g.name} />)}</datalist>
          <Field label="태그" hint="쉼표로 구분합니다."><input value={f.tags} onChange={(e) => put({ tags: e.target.value })} /></Field>
          <Field label="OS" hint="비워 두면 접속할 때 서버에서 알아내 채웁니다."><input value={f.os} placeholder={host?.osDetected ?? '예: Ubuntu 24.04 LTS'} onChange={(e) => put({ os: e.target.value })} /></Field>
          <Field label="메모" hint="암호화하지 않고 저장하며 내보낸 파일에도 들어갑니다. 비밀번호는 적지 마세요."><textarea rows={4} placeholder="예: 담당자, 용도, 점검 시간" style={memoStyle(f.memoColor)} value={f.memo} onChange={(e) => put({ memo: e.target.value })} /></Field>
          <MemoColor value={f.memoColor} used={customColors(hosts.map((h) => h.memoColor))} onChange={(memoColor) => put({ memoColor })} />
        </fieldset>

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

const KINDS = [['hosts', '호스트'], ['groups', '그룹'], ['auths', '로그인 정보'], ['topologies', '토폴로지'], ['forwards', '포워딩 규칙']] as const
const some = (labels: string[]): string => labels.slice(0, 5).join(', ') + (labels.length > 5 ? ` 외 ${labels.length - 5}개` : '')

/** ~/.ssh/config나 다른 환경에서 내보낸 JSON 파일을 가져오고, 지금 설정을 JSON 파일로 내보낸다. */
function TransferMenu() {
  const [importing, setImporting] = useState(false)
  const [preview, setPreview] = useState<SetupPreview | null>(null)
  const save = async (): Promise<void> => {
    let file: string | null = null
    if (await attempt(api.setupExport().then((f) => (file = f))) && file) toast(`내보냈습니다: ${file}. 비밀번호는 들어 있지 않습니다.`)
  }
  const pick = (): Promise<boolean> => attempt(api.setupPick().then(setPreview))
  const apply = async (): Promise<void> => {
    if (!(await attempt(api.setupApply()))) return
    await reloadSetup()
    setPreview(null)
    toast('설정을 적용했습니다.')
    void checkHealth()
  }
  return (
    <>
      <Popover wide label="가져오기/내보내기" trigger={<><ArrowDownUp size={15} /> 가져오기/내보내기 <ChevronDown size={13} /></>}>
        {(close) => (
          <div className="menu">
            <button onClick={() => (close(), setImporting(true))}><Download size={15} /> SSH config 가져오기</button>
            <button onClick={() => (close(), void pick())}><FileDown size={15} /> JSON에서 가져오기</button>
            <button onClick={() => (close(), void save())}><FileUp size={15} /> JSON으로 내보내기</button>
          </div>
        )}
      </Popover>
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
      {preview && (
        <Modal title="설정 가져오기" onClose={() => setPreview(null)}>
          <p>{preview.file}의 내용을 적용합니다. 같은 항목은 파일의 내용으로 바뀌고, 파일에 없는 항목은 그대로 남습니다.</p>
          <dl className="facts">
            {KINDS.map(([kind, label]) => <div key={kind} className="contents"><dt>{label}</dt><dd>추가 {preview.counts[kind].add}개, 바꿈 {preview.counts[kind].update}개</dd></div>)}
          </dl>
          {!!preview.needPassword.length && <p className="warn-text">비밀번호는 파일에 없어 접속할 때 입력해야 합니다: {some(preview.needPassword)}</p>}
          {!!preview.unlinked.length && <p className="warn-text">저장된 비밀번호가 새 서버로 전송되지 않도록 로그인 정보와 연결하지 않습니다. 확인한 뒤 호스트 편집에서 연결하세요: {some(preview.unlinked)}</p>}
          {!!preview.missingKey.length && <p className="warn-text">개인 키 파일이 이 컴퓨터에 없습니다: {some(preview.missingKey)}</p>}
          <footer>
            <button onClick={() => setPreview(null)}>취소</button>
            <button className="primary" autoFocus onClick={() => void apply()}>적용</button>
          </footer>
        </Modal>
      )}
    </>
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
