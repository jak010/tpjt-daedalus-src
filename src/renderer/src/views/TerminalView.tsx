import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { RotateCw } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { api, closeTab, onEvent, reconnect, setTab, useApp, type TermTab } from '../store'

const THEME = {
  background: '#0c0f14', foreground: '#dde2ec', cursor: '#eaa83f', cursorAccent: '#0c0f14', selectionBackground: '#3a4a6b',
  black: '#1b212c', red: '#ee6d6d', green: '#5fc992', yellow: '#eaa83f', blue: '#6ea3f2', magenta: '#b08cf0', cyan: '#5cc5cf', white: '#c9d0dd',
  brightBlack: '#66718a', brightRed: '#ff8d8d', brightGreen: '#82e0ae', brightYellow: '#ffc76b', brightBlue: '#94bdff', brightMagenta: '#cbb0ff', brightCyan: '#86dfe7', brightWhite: '#ffffff'
}

export function TerminalView({ tab, visible }: { tab: TermTab; visible: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal>(null)
  const { session, hostId } = tab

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
        else return !['KeyV', 'KeyT', 'KeyK', 'KeyW'].includes(e.code) // 붙여넣기와 탭 단축키는 브라우저 이벤트에 맡긴다.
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
      () => (setTab(session, { state: 'open' }), t.focus()),
      (err: Error) => setTab(session, { state: 'closed', error: err.message })
    )
    return () => {
      off()
      observer.disconnect()
      void api.termClose(session)
      t.dispose()
    }
  }, [session, hostId])

  useEffect(() => {
    if (visible) term.current?.focus()
  }, [visible])

  return (
    <div className="terminal">
      <div ref={box} className="xterm-box" />
      {tab.state === 'connecting' && <div className="term-banner"><span className="dot connecting" /> {tab.title}에 연결하는 중…<button onClick={() => void closeTab(tab.id)}>취소</button></div>}
      {tab.state === 'closed' && (
        <div className="term-banner" role="status">
          <span className={tab.error ? 'error-text' : ''}>{tab.error ?? '세션이 종료되었습니다.'}</span>
          <button className="primary" onClick={() => reconnect(tab.id)}><RotateCw size={14} /> 다시 연결</button>
          <button onClick={() => void closeTab(tab.id)}>탭 닫기</button>
        </div>
      )}
    </div>
  )
}
