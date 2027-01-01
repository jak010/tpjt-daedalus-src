import { Boxes, Columns2, Eye, FolderSync, KeyRound, Minus, Network, Plus, Rows2, Server, ShieldCheck, Waypoints, Wrench, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { osOf } from '../../shared/types'
import { arrange, paneIds, type Rect } from './layout'
import { activeTab, closePane, closeTab, focusPane, openTerminal, resizeSplit, splitActive, stepPane, stepZoom, ZOOMS, useApp, usePick, type TermTab, type View, type Where } from './store'
import { TopologyView } from './topology/TopologyView'
import { Modal, Overlays, Segmented, StatusDot } from './ui'
import { AuthsView } from './views/AuthsView'
import { ForwardsView } from './views/ForwardsView'
import { GroupsView } from './views/GroupsView'
import { HostsView } from './views/HostsView'
import { KnownHostsView } from './views/KnownHostsView'
import { SftpView } from './views/SftpView'
import { TerminalView } from './views/TerminalView'
import { ToolsView } from './views/ToolsView'

/** 여는 목적에 따라 나눈 메뉴. 자주 여는 묶음을 위에 둔다. */
const NAV: [string, [View, string, typeof Server][]][] = [
  ['서버', [['hosts', '호스트', Server], ['groups', '그룹', Boxes], ['topology', '토폴로지', Network]]],
  ['연결', [['sftp', 'SFTP', FolderSync], ['forwards', '포트 포워딩', Waypoints], ['tools', '도구', Wrench]]],
  ['보안', [['auths', '로그인 정보', KeyRound], ['known', '신뢰한 서버', ShieldCheck]]]
]

export function App() {
  const { active, view, tabs, panes, switcher, mac } = usePick('active', 'view', 'tabs', 'panes', 'switcher', 'mac')
  const placed = useMemo(() => tabs.map((tab) => ({ tab, ...arrange(tab.layout) })), [tabs])
  const onTerminal = tabs.some((t) => t.id === active)
  const go = (active: string): void => useApp.setState({ active })

  useEffect(() => {
    // macOS는 Cmd, 그 외에는 셸 단축키와 겹치지 않도록 Ctrl+Shift를 쓴다.
    const onKey = (e: KeyboardEvent): void => {
      const s = useApp.getState()
      if (!(s.mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey) || document.querySelector('dialog[open]')) return
      if (e.code === 'KeyK' || e.code === 'KeyT') useApp.setState({ switcher: true })
      else if (e.code === 'KeyW') void closePane(activeTab()?.focus ?? '')
      else if (e.code === 'KeyD') splitActive(s.mac && e.shiftKey ? 'col' : 'row')
      else if (e.code === 'KeyE' && !s.mac) splitActive('col')
      else if (e.code === 'BracketRight' || e.code === 'BracketLeft') stepPane(e.code === 'BracketRight' ? 1 : -1)
      else if (/^Digit[1-9]$/.test(e.code)) {
        const target = ['home', ...s.tabs.map((t) => t.id)][Number(e.code.slice(5)) - 1]
        if (target) go(target)
      } else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="app">
      <header className="titlebar">
        <button className="tab" aria-current={active === 'home'} onClick={() => go('home')}><Eye size={15} /> 홈</button>
        <span className="sep" />
        <div className="term-tabs">
          {tabs.map((t) => {
            const ids = paneIds(t.layout)
            const inside = panes.filter((p) => ids.includes(p.id))
            const title = inside.find((p) => p.id === t.focus)?.title ?? ''
            const state = inside.some((p) => p.state === 'open') ? 'connected' : inside.some((p) => p.state === 'connecting') ? 'connecting' : 'idle'
            return (
              <div key={t.id} className="tab term" aria-current={active === t.id}>
                <button onClick={() => go(t.id)} onAuxClick={(e) => e.button === 1 && void closeTab(t.id)}>
                  <span className={`dot ${state}`} />
                  <span className="ellipsis">{title}</span>
                  {ids.length > 1 && <span className="count" title={`화면 ${ids.length}개로 나뉨`}>{ids.length}</span>}
                </button>
                <button className="icon" aria-label={`${title} 닫기`} onClick={() => void closeTab(t.id)}><X size={13} /></button>
              </div>
            )
          })}
          <button className="icon" aria-label="새 터미널" title={`새 터미널 (${mac ? '⌘T' : 'Ctrl+Shift+T'})`} onClick={() => useApp.setState({ switcher: true })}>
            <Plus size={16} />
          </button>
        </div>
        {onTerminal && (
          <div className="split-tools">
            <button className="icon" aria-label="오른쪽으로 화면 분할" title={`오른쪽으로 분할 (${mac ? '⌘D' : 'Ctrl+Shift+D'})`} onClick={() => splitActive('row')}><Columns2 size={16} /></button>
            <button className="icon" aria-label="아래로 화면 분할" title={`아래로 분할 (${mac ? '⌘⇧D' : 'Ctrl+Shift+E'})`} onClick={() => splitActive('col')}><Rows2 size={16} /></button>
          </div>
        )}
      </header>

      <div className="stage">
        <div className="home" hidden={active !== 'home'}>
          <nav className="side" aria-label="주 메뉴">
            {NAV.map(([title, items]) => (
              <div key={title} className="side-group" role="group" aria-label={title}>
                <span className="side-title" aria-hidden>{title}</span>
                {items.map(([id, label, Icon]) => (
                  <button key={id} aria-current={view === id} onClick={() => useApp.setState(id === 'topology' ? { view: id, topologyId: null } : { view: id })}><Icon size={17} /> {label}</button>
                ))}
              </div>
            ))}
            <span className="grow" />
            <ZoomControl />
          </nav>
          {view === 'hosts' && <HostsView />}
          {view === 'groups' && <GroupsView />}
          {view === 'topology' && <TopologyView />}
          {view === 'forwards' && <ForwardsView />}
          {view === 'auths' && <AuthsView />}
          {view === 'known' && <KnownHostsView />}
          {/* 다른 메뉴로 옮겨도 연결과 보던 폴더를 유지하도록 숨기기만 한다. */}
          <div className="keep" hidden={view !== 'sftp'}><SftpView /></div>
          <div className="keep" hidden={view !== 'tools'}><ToolsView /></div>
        </div>
        {/* 화면을 나누거나 닫아도 다른 터미널이 새로 만들어지지 않도록, 배치와 상관없이 한 줄로 두고 위치만 정한다. */}
        {panes.map((p) => {
          const at = placed.find((x) => x.panes.has(p.id))
          if (!at) return null
          const { tab } = at
          const focus = (): void => focusPane(tab.id, p.id)
          return (
            <div key={p.id} data-pane={p.id} className="fill" style={inset(at.panes.get(p.id)!)} hidden={active !== tab.id} onPointerDownCapture={focus} onFocusCapture={focus}>
              <TerminalView key={p.session} pane={p} focused={active === tab.id && tab.focus === p.id} split={at.panes.size > 1} />
            </div>
          )
        })}
        {placed.filter((x) => x.tab.id === active).map((x) => <Dividers key={x.tab.id} tab={x.tab} splits={x.splits} />)}
      </div>
      {switcher && <Switcher />}
      <Overlays />
    </div>
  )
}

const pct = (n: number): string => `${n * 100}%`
const inset = (r: Rect): React.CSSProperties => ({ left: pct(r.x), top: pct(r.y), right: pct(1 - r.x - r.w), bottom: pct(1 - r.y - r.h) })

/** 나눈 화면 사이의 경계. 끌면 크기가 바뀌고, 두 번 누르면 반으로 돌아간다. */
function Dividers({ tab, splits }: { tab: TermTab; splits: ReturnType<typeof arrange>['splits'] }) {
  return splits.map(({ split, rect }) => {
    const row = split.dir === 'row'
    return (
      <div
        key={split.id} className={`divider ${split.dir}`} role="separator" aria-orientation={row ? 'vertical' : 'horizontal'} aria-label="화면 크기 조절"
        style={row
          ? { left: pct(rect.x + rect.w * split.ratio), top: pct(rect.y), height: pct(rect.h) }
          : { top: pct(rect.y + rect.h * split.ratio), left: pct(rect.x), width: pct(rect.w) }}
        onPointerDown={(e) => (e.preventDefault(), e.currentTarget.setPointerCapture(e.pointerId))}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
          const box = e.currentTarget.parentElement!.getBoundingClientRect()
          const at = row ? (e.clientX - box.left) / box.width : (e.clientY - box.top) / box.height
          resizeSplit(tab.id, split.id, row ? (at - rect.x) / rect.w : (at - rect.y) / rect.h)
        }}
        onDoubleClick={() => resizeSplit(tab.id, split.id, 0.5)}
      />
    )
  })
}

function ZoomControl() {
  const zoom = useApp((s) => s.zoom)
  return (
    <div className="zoom" role="group" aria-label="화면 크기">
      <button className="icon" data-tip="작게" aria-label="화면 작게" disabled={zoom === ZOOMS[0]} onClick={() => stepZoom(-1)}><Minus size={15} /></button>
      <button className="percent" data-tip="100%로" aria-label={`화면 크기 ${Math.round(zoom * 100)}%, 누르면 100%로`} onClick={() => stepZoom(0)}>{Math.round(zoom * 100)}%</button>
      <button className="icon" data-tip="크게" aria-label="화면 크게" disabled={zoom === ZOOMS.at(-1)} onClick={() => stepZoom(1)}><Plus size={15} /></button>
    </div>
  )
}

function Switcher() {
  const hosts = useApp((s) => s.hosts)
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const [where, setWhere] = useState<Where>('tab')
  const canSplit = useApp((s) => s.tabs.some((t) => t.id === s.active))
  const input = useRef<HTMLInputElement>(null)
  const close = (): void => useApp.setState({ switcher: false })
  const found = useMemo(() => {
    const q = query.toLowerCase()
    return hosts
      .filter((h) => [h.label, h.address, h.username, h.group ?? '', osOf(h) ?? '', h.memo ?? '', ...h.tags].some((t) => t.toLowerCase().includes(q)))
      .sort((a, b) => (b.lastConnectedAt ?? 0) - (a.lastConnectedAt ?? 0))
      .slice(0, 50)
  }, [hosts, query])
  return (
    <Modal title="어디에 접속할까요?" onClose={close}>
      {canSplit && <Segmented label="여는 위치" value={where} onChange={(w) => (setWhere(w), input.current?.focus())} options={[['tab', '새 탭'], ['row', '오른쪽에 분할'], ['col', '아래에 분할']]} />}
      <input
        ref={input} autoFocus placeholder="이름, 주소, 태그, 메모로 찾기" aria-label="호스트 찾기" value={query}
        onChange={(e) => (setQuery(e.target.value), setAt(0))}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'ArrowDown') setAt(Math.min(at + 1, found.length - 1))
          else if (e.key === 'ArrowUp') setAt(Math.max(at - 1, 0))
          else if (e.key === 'Enter' && found[at]) openTerminal(found[at].id, where)
          else return
          e.preventDefault()
        }}
      />
      <ul className="switch-list">
        {found.map((h, i) => (
          <li key={h.id}>
            <button className={i === at ? 'on' : ''} onMouseEnter={() => setAt(i)} onClick={() => openTerminal(h.id, where)}>
              <StatusDot hostId={h.id} /> <b className="ellipsis">{h.label}</b> <code className="ellipsis">{h.username}@{h.address}</code>
            </button>
          </li>
        ))}
        {!found.length && <li className="muted">{hosts.length ? '찾는 호스트가 없습니다.' : '먼저 홈에서 호스트를 추가하세요.'}</li>}
      </ul>
    </Modal>
  )
}
