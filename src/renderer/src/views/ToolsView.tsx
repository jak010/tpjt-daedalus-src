import { Activity, ChevronRight, CircleAlert, CircleCheck, CircleSlash, CircleX, Copy, EthernetPort, Globe, ListTree, LoaderCircle, LogIn, Play, RotateCw, Search, Square, Unplug } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { describeTool, type ToolKind, type ToolResult, type ToolState, type ToolValues } from '../../../shared/tools'
import type { HostView } from '../../../shared/types'
import { colorHex } from '../colors'
import { byGroup } from '../order'
import { api, attempt, onEvent, toast, useApp, usePick } from '../store'
import { Field, StatusDot } from '../ui'
import { matchHost, TagFilter } from './HostsView'

const TOOLS: [ToolKind, string, typeof Globe, string][] = [
  ['port', '포트 확인', EthernetPort, '고른 호스트에서 대상의 포트에 연결되는지 확인합니다.'],
  ['ping', 'Ping', Activity, '고른 호스트에서 대상까지의 응답 시간과 손실률을 잽니다.'],
  ['dns', 'DNS 조회', ListTree, '도메인이 호스트마다 어떤 IP로 풀리는지 비교합니다.'],
  ['http', 'HTTP 확인', Globe, '고른 호스트에서 URL에 접속해 상태 코드와 응답 시간을 봅니다.'],
  ['listen', '열린 포트', Unplug, '고른 호스트에서 연결을 기다리는 TCP 포트와 프로세스를 봅니다.']
]
const titleOf = (kind: ToolKind): string => TOOLS.find(([k]) => k === kind)![1]

/** 한 번 실행한 내용. 일부만 다시 실행해도 처음 적은 값을 쓴다. */
interface Run {
  /** 지금 실행 중인 id. 끝나면 비운다. */
  active: string[]
  /** 이 결과에 속하는 모든 실행의 id. 마지막 결과가 완료 응답보다 늦게 올 수 있어 따로 둔다. */
  ids: string[]
  subject: string
  at: Date
  values: ToolValues
  hosts: { id: string; label: string }[]
  results: Record<string, ToolResult>
}
const RANK: Record<ToolState, number> = { fail: 0, login: 1, missing: 2, warn: 3, cancelled: 4, ok: 5, running: 6, waiting: 7 }
const ICON: Record<ToolState, [typeof Globe, string]> = {
  ok: [CircleCheck, '정상'], warn: [CircleAlert, '확인 필요'], fail: [CircleX, '실패'], login: [LogIn, '로그인 필요'],
  missing: [CircleSlash, '실행할 수 없음'], cancelled: [CircleSlash, '중지됨'], running: [LoaderCircle, '실행 중'], waiting: [LoaderCircle, '대기 중']
}
const WAITING = { state: 'waiting' as const, summary: '대기 중' }

/** DNS 결과가 다수와 다른 호스트. 반반이면 어느 쪽이 맞는지 알 수 없으므로 모두 표시한다. */
function oddHosts(kind: ToolKind, results: ToolResult[]): Set<string> {
  const ok = kind === 'dns' ? results.filter((r) => r.state === 'ok') : []
  const counts = new Map<string, number>()
  for (const r of ok) counts.set(r.summary, (counts.get(r.summary) ?? 0) + 1)
  if (counts.size < 2) return new Set()
  const most = Math.max(...counts.values())
  const common = [...counts].filter(([, n]) => n === most)
  return new Set(ok.filter((r) => common.length > 1 || r.summary !== common[0][0]).map((r) => r.hostId))
}

export function ToolsView() {
  const [kind, setKind] = useState<ToolKind>('port')
  const [values, setValues] = useState<ToolValues>({ target: '', ports: '', url: '' })
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [runs, setRuns] = useState<Partial<Record<ToolKind, Run>>>({})
  const [error, setError] = useState('')
  const hosts = useApp((s) => s.hosts)
  const ids = useMemo(() => hosts.filter((h) => chosen.has(h.id)).map((h) => h.id), [hosts, chosen])

  const patch = (at: ToolKind, change: (run: Run) => Run): void => setRuns((all) => (all[at] ? { ...all, [at]: change(all[at]) } : all))
  useEffect(() => onEvent((e) => {
    if (e.t !== 'tool') return
    setRuns((all) => {
      const at = (Object.keys(all) as ToolKind[]).find((k) => all[k]!.ids.includes(e.id))
      return at ? { ...all, [at]: { ...all[at]!, results: { ...all[at]!.results, [e.result.hostId]: e.result } } } : all
    })
  }), [])

  const execute = async (at: ToolKind, hostIds: string[], values: ToolValues, interactive?: boolean): Promise<void> => {
    const id = crypto.randomUUID()
    patch(at, (run) => ({ ...run, active: [...run.active, id], ids: [...run.ids, id], results: { ...run.results, ...Object.fromEntries(hostIds.map((h) => [h, { hostId: h, ...WAITING }])) } }))
    await attempt(api.toolRun(id, { kind: at, hostIds, values, interactive }))
    patch(at, (run) => ({ ...run, active: run.active.filter((x) => x !== id) }))
  }
  const start = (): void => {
    let subject: string
    try {
      subject = describeTool(kind, values)
    } catch (err) {
      return setError((err as Error).message)
    }
    setError('')
    const labels = new Map(hosts.map((h) => [h.id, h.label]))
    setRuns((all) => ({ ...all, [kind]: { active: [], ids: [], subject, at: new Date(), values, hosts: ids.map((id) => ({ id, label: labels.get(id)! })), results: {} } }))
    void execute(kind, ids, values)
  }

  const run = runs[kind]
  const busy = !!run?.active.length
  const put = (change: Partial<ToolValues>): void => (setValues({ ...values, ...change }), setError(''))
  const addresses = useMemo(() => [...new Set(hosts.map((h) => h.address))], [hosts])
  return (
    <main className="page tools">
      <div className="toolbar"><h1>도구</h1></div>
      <div className="tool-tabs" role="radiogroup" aria-label="도구">
        {TOOLS.map(([id, name, Icon]) => (
          <button key={id} role="radio" aria-checked={kind === id} onClick={() => (setKind(id), setError(''))}>
            <Icon size={16} /> {name}{!!runs[id]?.active.length && <LoaderCircle size={13} className="spin" aria-label="실행 중" />}
          </button>
        ))}
      </div>
      {!hosts.length ? (
        <div className="empty"><h2>등록된 호스트가 없습니다</h2><p>호스트를 추가하면 그 서버에서 네트워크를 점검할 수 있습니다.</p></div>
      ) : (
        <div className="tool-body">
          <HostPicker chosen={chosen} onChange={setChosen} />
          <div className="tool-main">
            <form className="tool-form" onSubmit={(e) => (e.preventDefault(), start())}>
              <p className="muted">{TOOLS.find(([id]) => id === kind)![3]}</p>
              <div className="tool-inputs">
                {(kind === 'port' || kind === 'ping' || kind === 'dns') && (
                  <Field label={kind === 'dns' ? '도메인' : '대상 주소'}>
                    <input spellCheck={false} list={kind === 'dns' ? undefined : 'tool-addresses'} placeholder={kind === 'dns' ? '예: api.example.com' : '예: 10.0.0.5, db.internal'} value={values.target} onChange={(e) => put({ target: e.target.value })} />
                  </Field>
                )}
                {kind === 'port' && <Field label="포트"><input spellCheck={false} placeholder="예: 80, 443, 8000-8003" value={values.ports} onChange={(e) => put({ ports: e.target.value })} /></Field>}
                {kind === 'http' && <Field label="URL"><input spellCheck={false} placeholder="예: https://api.example.com/health" value={values.url} onChange={(e) => put({ url: e.target.value })} /></Field>}
                <datalist id="tool-addresses">{addresses.map((a) => <option key={a} value={a} />)}</datalist>
                {busy
                  ? <button key="stop" type="button" onClick={() => run.active.forEach((id) => void api.toolCancel(id))}><Square size={13} /> 중지</button>
                  : <button key="run" className="primary" disabled={!ids.length}><Play size={14} /> {ids.length ? `호스트 ${ids.length}개에서 실행` : '호스트를 고르세요'}</button>}
              </div>
              {error && <p className="error-text" role="alert">{error}</p>}
            </form>
            {run && <Results key={run.at.getTime()} kind={kind} run={run} busy={busy} onRun={(hostIds, interactive) => void execute(kind, hostIds, run.values, interactive)} />}
          </div>
        </div>
      )}
    </main>
  )
}

/** 일부만 골랐으면 가로줄로 보여주는 체크 상자 */
function CheckAll({ label, list, chosen, onChange, children }: { label: string; list: HostView[]; chosen: Set<string>; onChange(next: Set<string>): void; children: React.ReactNode }) {
  const count = list.filter((h) => chosen.has(h.id)).length
  const all = !!list.length && count === list.length
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => void (ref.current!.indeterminate = !!count && !all), [count, all])
  return (
    <label className="check">
      <input ref={ref} type="checkbox" aria-label={label} checked={all} disabled={!list.length} onChange={() => {
        const next = new Set(chosen)
        for (const h of list) all ? next.delete(h.id) : next.add(h.id)
        onChange(next)
      }} />
      {children}
    </label>
  )
}

function HostPicker({ chosen, onChange }: { chosen: Set<string>; onChange(next: Set<string>): void }) {
  const { hosts, groups, order } = usePick('hosts', 'groups', 'order')
  const [query, setQuery] = useState('')
  const [pickedTags, setPickedTags] = useState<string[]>([])
  const tags = useMemo(() => [...new Set(hosts.flatMap((h) => h.tags))].sort((a, b) => a.localeCompare(b, 'ko')), [hosts])
  const picked = pickedTags.filter((t) => tags.includes(t))
  const found = hosts.filter((h) => matchHost(h, query) && picked.every((t) => h.tags.includes(t)))
  const total = hosts.filter((h) => chosen.has(h.id)).length
  const hidden = total - found.filter((h) => chosen.has(h.id)).length
  return (
    <section className="tool-hosts" aria-label="실행할 호스트">
      <label className="search"><Search size={15} /><input placeholder="이름, 주소, 태그로 찾기" aria-label="호스트 찾기" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      <TagFilter tags={tags} picked={picked} found={found} onChange={setPickedTags} />
      <div className="tool-count">
        <CheckAll label="보이는 호스트 모두 고르기" list={found} chosen={chosen} onChange={onChange}>{total}개 선택{!!hidden && <span className="muted">(보이지 않는 {hidden}개 포함)</span>}</CheckAll>
        {!!total && <button type="button" className="link" onClick={() => onChange(new Set())}>모두 해제</button>}
      </div>
      <div className="tool-list">
        {!found.length && <p className="muted">맞는 호스트가 없습니다.</p>}
        {byGroup(found, groups, order).map(([name, list]) => (
          <div key={name} role="group" aria-label={name || '그룹 없음'}>
            <CheckAll label={`${name || '그룹 없음'} 그룹 모두 고르기`} list={list} chosen={chosen} onChange={onChange}>
              {name && <span className="swatch" style={{ background: colorHex(groups.find((g) => g.name === name)?.color ?? 'slate') }} />}
              <b>{name || '그룹 없음'}</b> <span className="count">{list.length}</span>
            </CheckAll>
            {list.map((h) => (
              <label key={h.id} className="check host">
                <input type="checkbox" aria-label={h.label} checked={chosen.has(h.id)} onChange={() => {
                  const next = new Set(chosen)
                  if (!next.delete(h.id)) next.add(h.id)
                  onChange(next)
                }} />
                <StatusDot hostId={h.id} /><span>{h.label}</span>
              </label>
            ))}
          </div>
        ))}
      </div>
    </section>
  )
}

function Results({ kind, run, busy, onRun }: { kind: ToolKind; run: Run; busy: boolean; onRun(hostIds: string[], interactive?: boolean): void }) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const existing = useApp((s) => s.hosts)
  const results = run.hosts.map((h) => run.results[h.id] ?? { hostId: h.id, ...WAITING })
  const odd = oddHosts(kind, results)
  const label = new Map(run.hosts.map((h) => [h.id, h.label]))
  // 실행하는 동안에는 줄이 움직이지 않게 두고, 끝나면 살펴볼 것을 위로 올린다.
  const rank = (r: ToolResult): number => (odd.has(r.hostId) ? RANK.warn : RANK[r.state])
  const rows = busy ? results : [...results].sort((a, b) => rank(a) - rank(b))
  const exists = (id: string): boolean => existing.some((h) => h.id === id)
  const failed = results.filter((r) => ['fail', 'cancelled'].includes(r.state) && exists(r.hostId)).map((r) => r.hostId)
  const count = (...states: ToolState[]): number => results.filter((r) => states.includes(r.state)).length
  const left = count('waiting', 'running')
  const totals = ([['정상', count('ok')], ['확인 필요', count('warn')], ['실패', count('fail')], ['로그인 필요', count('login')], ['실행할 수 없음', count('missing')], ['중지됨', count('cancelled')]] as const).filter(([, n]) => n)

  const copy = async (): Promise<void> => {
    const lines = rows.map((r) => [label.get(r.hostId), ICON[r.state][1], r.summary, r.items?.map((i) => `${i.label}${i.state === 'fail' ? ' 실패' : ''}${i.note ? ` (${i.note})` : ''}`).join(', ') ?? ''].join('\t').trimEnd())
    await navigator.clipboard.writeText([`${titleOf(kind)} ${run.subject}`.trim(), run.at.toLocaleString('ko'), ...lines].join('\n'))
    toast('결과를 복사했습니다.')
  }
  return (
    <section className="tool-results" aria-label="결과">
      <header>
        <div className="grow">
          <h3>{titleOf(kind)} {run.subject && <code>{run.subject}</code>}</h3>
          <p className="muted" role="status">{run.at.toLocaleTimeString('ko', { hour: '2-digit', minute: '2-digit' })} 실행{left ? `, ${results.length}개 중 ${results.length - left}개 완료` : totals.map(([name, n]) => `, ${name} ${n}개`).join('')}</p>
        </div>
        {!busy && !!failed.length && <button onClick={() => onRun(failed)}><RotateCw size={14} /> 실패한 {failed.length}개 다시 실행</button>}
        {!busy && <button onClick={() => void copy()}><Copy size={14} /> 결과 복사</button>}
      </header>
      {!!odd.size && <p className="warn-text">호스트마다 조회된 IP가 다릅니다.</p>}
      <ul>
        {rows.map((r) => {
          const state = odd.has(r.hostId) ? 'warn' : r.state
          const [Icon, text] = ICON[state]
          const isOpen = open.has(r.hostId)
          return (
            <li key={r.hostId} data-state={state}>
              <div className="tool-row">
                <Icon size={16} role="img" aria-label={text} className={state === 'running' ? 'spin' : undefined} />
                <b>{label.get(r.hostId)}</b>
                <div className="tool-value">
                  {r.state === 'running' ? <span className="muted">실행 중</span> : <span className={r.state === 'waiting' ? 'muted' : undefined}>{r.summary}{odd.has(r.hostId) && <span className="warn-text"> 다른 호스트와 다름</span>}</span>}
                  {!!r.items?.length && (
                    <div className="tool-items">
                      {r.items.map((i) => <span key={i.label} data-state={i.state} title={i.state === 'quiet' ? '이 서버 안에서만 접속할 수 있습니다' : undefined}><code>{i.label}</code>{i.note && ` ${i.note}`}</span>)}
                    </div>
                  )}
                </div>
                {r.state === 'login' && exists(r.hostId) && <button disabled={busy} onClick={() => onRun([r.hostId], true)}><LogIn size={14} /> 로그인하고 실행</button>}
                {r.output && (
                  <button className="icon fold-toggle" aria-expanded={isOpen} aria-label={`${label.get(r.hostId)} 원본 출력`} title="원본 출력" onClick={() => {
                    const next = new Set(open)
                    if (!next.delete(r.hostId)) next.add(r.hostId)
                    setOpen(next)
                  }}><ChevronRight size={15} className="chevron" /></button>
                )}
              </div>
              {isOpen && r.output && <pre>{r.output}</pre>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
