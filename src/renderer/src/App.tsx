import { Boxes, Eye, FolderSync, Minus, Network, Plus, Server, ShieldCheck, Waypoints, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { osOf } from '../../shared/types'
import { closeTab, openTerminal, stepZoom, ZOOMS, useApp, usePick, type View } from './store'
import { TopologyView } from './topology/TopologyView'
import { Modal, Overlays, StatusDot } from './ui'
import { ForwardsView } from './views/ForwardsView'
import { GroupsView } from './views/GroupsView'
import { HostsView } from './views/HostsView'
import { KnownHostsView } from './views/KnownHostsView'
import { SftpView } from './views/SftpView'
import { TerminalView } from './views/TerminalView'

const NAV: [View, string, typeof Server][] = [
  ['hosts', '호스트', Server],
  ['groups', '그룹', Boxes],
  ['topology', '토폴로지', Network],
  ['forwards', '포트 포워딩', Waypoints],
  ['known', '알려진 호스트', ShieldCheck]
]

export function App() {
  const { active, view, tabs, switcher, mac } = usePick('active', 'view', 'tabs', 'switcher', 'mac')
  const go = (active: string): void => useApp.setState({ active })

  useEffect(() => {
    // macOS는 Cmd, 그 외에는 셸 단축키와 겹치지 않도록 Ctrl+Shift를 쓴다.
    const onKey = (e: KeyboardEvent): void => {
      const s = useApp.getState()
      if (!(s.mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey) || document.querySelector('dialog[open]')) return
      if (e.code === 'KeyK' || e.code === 'KeyT') useApp.setState({ switcher: true })
      else if (e.code === 'KeyW') void closeTab(s.active)
      else if (/^Digit[1-9]$/.test(e.code)) {
        const target = ['home', 'sftp', ...s.tabs.map((t) => t.id)][Number(e.code.slice(5)) - 1]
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
        <button className="tab" aria-current={active === 'sftp'} onClick={() => go('sftp')}><FolderSync size={15} /> SFTP</button>
        <span className="sep" />
        <div className="term-tabs">
          {tabs.map((t) => (
            <div key={t.id} className="tab term" aria-current={active === t.id}>
              <button onClick={() => go(t.id)} onAuxClick={(e) => e.button === 1 && void closeTab(t.id)}>
                <span className={`dot ${t.state === 'open' ? 'connected' : t.state === 'connecting' ? 'connecting' : 'idle'}`} />
                <span className="ellipsis">{t.title}</span>
              </button>
              <button className="icon" aria-label={`${t.title} 닫기`} onClick={() => void closeTab(t.id)}><X size={13} /></button>
            </div>
          ))}
          <button className="icon" aria-label="새 터미널" title={`새 터미널 (${mac ? '⌘T' : 'Ctrl+Shift+T'})`} onClick={() => useApp.setState({ switcher: true })}>
            <Plus size={16} />
          </button>
        </div>
      </header>

      <div className="stage">
        <div className="home" hidden={active !== 'home'}>
          <nav className="side" aria-label="주 메뉴">
            {NAV.map(([id, label, Icon]) => (
              <button key={id} aria-current={view === id} onClick={() => useApp.setState({ view: id })}><Icon size={17} /> {label}</button>
            ))}
            <span className="grow" />
            <ZoomControl />
          </nav>
          {view === 'hosts' && <HostsView />}
          {view === 'groups' && <GroupsView />}
          {view === 'topology' && <TopologyView />}
          {view === 'forwards' && <ForwardsView />}
          {view === 'known' && <KnownHostsView />}
        </div>
        <div className="fill" hidden={active !== 'sftp'}><SftpView /></div>
        {tabs.map((t) => (
          <div key={t.id} className="fill" hidden={active !== t.id}><TerminalView key={t.session} tab={t} visible={active === t.id} /></div>
        ))}
      </div>
      {switcher && <Switcher />}
      <Overlays />
    </div>
  )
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
  const close = (): void => useApp.setState({ switcher: false })
  const found = useMemo(() => {
    const q = query.toLowerCase()
    return hosts
      .filter((h) => [h.label, h.address, h.username, h.group ?? '', osOf(h) ?? '', ...h.tags].some((t) => t.toLowerCase().includes(q)))
      .sort((a, b) => (b.lastConnectedAt ?? 0) - (a.lastConnectedAt ?? 0))
      .slice(0, 50)
  }, [hosts, query])
  return (
    <Modal title="어디에 접속할까요?" onClose={close}>
      <input
        autoFocus placeholder="이름, 주소, 태그로 찾기" aria-label="호스트 찾기" value={query}
        onChange={(e) => (setQuery(e.target.value), setAt(0))}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'ArrowDown') setAt(Math.min(at + 1, found.length - 1))
          else if (e.key === 'ArrowUp') setAt(Math.max(at - 1, 0))
          else if (e.key === 'Enter' && found[at]) openTerminal(found[at].id)
          else return
          e.preventDefault()
        }}
      />
      <ul className="switch-list">
        {found.map((h, i) => (
          <li key={h.id}>
            <button className={i === at ? 'on' : ''} onMouseEnter={() => setAt(i)} onClick={() => openTerminal(h.id)}>
              <StatusDot hostId={h.id} /> <b className="ellipsis">{h.label}</b> <code className="ellipsis">{h.username}@{h.address}</code>
            </button>
          </li>
        ))}
        {!found.length && <li className="muted">{hosts.length ? '찾는 호스트가 없습니다.' : '먼저 홈에서 호스트를 추가하세요.'}</li>}
      </ul>
    </Modal>
  )
}
