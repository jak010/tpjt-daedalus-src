import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { RotateCw, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { activeTab, api, closePane, onEvent, reconnect, setPane, useApp, type TermPane } from '../store'

const THEME = {
  background: '#0c0f14', foreground: '#dde2ec', cursor: '#eaa83f', cursorAccent: '#0c0f14', selectionBackground: '#3a4a6b',
  black: '#1b212c', red: '#ee6d6d', green: '#5fc992', yellow: '#eaa83f', blue: '#6ea3f2', magenta: '#b08cf0', cyan: '#5cc5cf', white: '#c9d0dd',
  brightBlack: '#66718a', brightRed: '#ff8d8d', brightGreen: '#82e0ae', brightYellow: '#ffc76b', brightBlue: '#94bdff', brightMagenta: '#cbb0ff', brightCyan: '#86dfe7', brightWhite: '#ffffff'
}

export function TerminalView({ pane, focused, split }: { pane: TermPane; /** 화면에 보이며 입력을 받는지 */ focused: boolean; /** 한 탭에 여러 개가 있는지 */ split: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal>(null)
  const { session, hostId } = pane

  useEffect(() => {
    const t = new Terminal({
      fontFamily: '"SF Mono", Menlo, "Cascadia Mono", Consolas, "D2Coding", monospace',
      fontSize: 13, lineHeight: 1.2, cursorBlink: true, scrollback: 10_000, theme: THEME
    })
    term.current = t
    const fit = new FitAddon()
    t.loadAddon(fit)
    t.open(box.current!)
    fit.fit()
    if (!useApp.getState().mac) {
      t.attachCustomKeyEventHandler((e) => {
        if (e.type !== 'keydown' || !e.ctrlKey || !e.shiftKey) return true
        if (e.code === 'KeyC') void navigator.clipboard.writeText(t.getSelection())
        else return !['KeyV', 'KeyT', 'KeyK', 'KeyW', 'KeyD', 'KeyE', 'BracketLeft', 'BracketRight'].includes(e.code) // 붙여넣기와 탭 단축키는 브라우저 이벤트에 맡긴다.
        e.preventDefault()
        return false
      })
    }
    const off = onEvent((e) => {
      if (e.t === 'term:data' && e.id === session) t.write(e.data, () => void api.termAck(session, e.data.length))
    })
    t.onData((d) => void api.termWrite(session, d))
    t.onBinary((d) => void api.termWrite(session, d))
    t.onResize(({ cols, rows }) => void api.termResize(session, cols, rows))
    const observer = new ResizeObserver(() => box.current?.offsetParent && fit.fit())
    observer.observe(box.current!)

    api.termOpen(session, hostId, t.cols, t.rows).then(
      () => {
        setPane(session, { state: 'open' })
        if (activeTab()?.focus === pane.id && !document.querySelector('dialog[open]')) t.focus() // 그사이 다른 화면을 쓰고 있으면 빼앗지 않는다.
      },
      (err: Error) => setPane(session, { state: 'closed', error: err.message })
    )
    return () => {
      off()
      observer.disconnect()
      void api.termClose(session)
      t.dispose()
    }
  }, [session, hostId])

  useEffect(() => {
    if (focused) term.current?.focus()
  }, [focused])

  return (
    <div className="terminal">
      {split && (
        <header className={focused ? 'pane-head on' : 'pane-head'}>
          <span className={`dot ${pane.state === 'open' ? 'connected' : pane.state === 'connecting' ? 'connecting' : 'idle'}`} />
          <span className="ellipsis grow">{pane.title}</span>
          <button className="icon" aria-label={`${pane.title} 화면 닫기`} title="이 화면 닫기" onClick={() => void closePane(pane.id)}><X size={12} /></button>
        </header>
      )}
      <div ref={box} className="xterm-box" />
      {pane.state === 'connecting' && <div className="term-banner"><span className="dot connecting" /> {pane.title}에 연결하는 중…<button onClick={() => void closePane(pane.id)}>취소</button></div>}
      {pane.state === 'closed' && (
        <div className="term-banner" role="status">
          <span className={pane.error ? 'error-text' : ''}>{pane.error ?? '세션이 종료되었습니다.'}</span>
          <button className="primary" onClick={() => reconnect(pane.id)}><RotateCw size={14} /> 다시 연결</button>
          <button onClick={() => void closePane(pane.id)}>{split ? '화면 닫기' : '탭 닫기'}</button>
        </div>
      )}
    </div>
  )
}
