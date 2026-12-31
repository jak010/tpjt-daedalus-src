import { X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ConnState, Health } from '../../shared/types'
import { api, useApp } from './store'

export function Modal({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog ref={ref} className={wide ? 'modal wide' : 'modal'} aria-label={title} onCancel={(e) => (e.preventDefault(), onClose())}>
      <h2>{title}</h2>
      {children}
    </dialog>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label><span>{label}</span>{children}</label>
      {hint && <small>{hint}</small>}
    </div>
  )
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T
  options: [T, string][]
  onChange(value: T): void
  label: string
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  )
}

export function Drawer({ title, subject, onClose, children }: { title: string; /** 무엇을 편집하는지. 목록이 가려져도 알 수 있게 제목 아래에 둔다. */ subject?: ReactNode; onClose(): void; children: ReactNode }) {
  return (
    <aside className="drawer" aria-label={title} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <header>
        <div className="drawer-title"><h2>{title}</h2>{subject}</div>
        <button className="icon" onClick={onClose} aria-label="닫기"><X size={16} /></button>
      </header>
      {children}
    </aside>
  )
}

/** 화면 아래쪽에서 열려도 내용이 잘리지 않게 한다. */
const reveal = (el: HTMLElement | null): void => {
  el?.scrollIntoView({ block: 'nearest' })
}

/** 버튼 아래에 열리는 작은 창. 바깥을 누르거나 Esc를 누르면 닫힌다. */
export function Popover({ label, trigger, disabled, wide, children }: { label: string; trigger: ReactNode; disabled?: boolean; /** 글자가 있는 버튼. 창은 오른쪽 끝에 맞춘다. */ wide?: boolean; children(close: () => void): ReactNode }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: Event): void => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Element)) setOpen(false)
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('keydown', close)
    }
  }, [open])
  return (
    <div ref={ref} className={wide ? 'chooser end' : 'chooser'}>
      <button className={wide ? undefined : 'icon'} aria-label={label} title={label} aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>{trigger}</button>
      {open && <div className="popover" ref={reveal}>{children(() => setOpen(false))}</div>}
    </div>
  )
}

function describe(conn: ConnState, health?: Health): { kind: string; text: string; detail: string } {
  if (conn === 'connected') return { kind: 'connected', text: '연결됨', detail: '접속해 있습니다' }
  if (conn === 'connecting') return { kind: 'connecting', text: '연결 중', detail: '접속하는 중입니다' }
  if (health?.state === 'up') return { kind: 'up', text: '응답함', detail: `SSH 포트가 응답합니다 (${health.ms}ms)` }
  if (health?.state === 'down') return { kind: 'failed', text: '응답 없음', detail: health.reason ?? '' }
  return { kind: 'idle', text: '확인 안 됨', detail: health?.reason ?? '아직 상태를 확인하지 않았습니다' }
}
const useStatus = (hostId: string): ReturnType<typeof describe> => {
  const conn = useApp((s) => s.connections[hostId] ?? 'idle')
  const health = useApp((s) => s.health[hostId])
  return describe(conn, health)
}

/** 접속 상태와 서버의 응답 여부. 색을 구분하기 어려워도 알 수 있게 모양과 설명을 함께 쓴다. */
export function StatusDot({ hostId }: { hostId: string }) {
  const { kind, text, detail } = useStatus(hostId)
  return <span className={`dot ${kind}`} title={`${text}: ${detail}`} role="img" aria-label={text} />
}
/** 정상 응답은 점만으로 알 수 있어 글자를 생략한다. 점이 서로 비슷한 나머지 상태는 글자로 구분한다. */
export function StatusText({ hostId }: { hostId: string }) {
  const { kind, text, detail } = useStatus(hostId)
  if (kind === 'up') return null
  return <span className={`status-text ${kind}`} title={detail}>{text}</span>
}

export function Overlays() {
  const dialog = useApp((s) => s.dialog)
  const prompt = useApp((s) => s.prompts[0])
  const toast = useApp((s) => s.toast)
  return (
    <>
      {dialog && <DialogView key={dialog.title} />}
      {prompt && <PromptView key={prompt.id} />}
      {toast && (
        <div key={toast.key} popover="manual" ref={(el) => el?.showPopover()} className={toast.error ? 'toast error' : 'toast'} role={toast.error ? 'alert' : 'status'}>
          {toast.text}
        </div>
      )}
    </>
  )
}

function DialogView() {
  const d = useApp((s) => s.dialog)!
  const [value, setValue] = useState(d.input?.value ?? '')
  return (
    <Modal title={d.title} onClose={() => d.resolve(null)}>
      <form onSubmit={(e) => (e.preventDefault(), d.resolve(value.trim()))}>
        {d.message && <p>{d.message}</p>}
        {d.input && (
          <Field label={d.input.label}>
            <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} />
          </Field>
        )}
        <footer>
          <button type="button" onClick={() => d.resolve(null)}>취소</button>
          <button className={d.danger ? 'danger' : 'primary'} disabled={!!d.input && !value.trim()} autoFocus={!d.input}>{d.confirm}</button>
        </footer>
      </form>
    </Modal>
  )
}

function PromptView() {
  const p = useApp((s) => s.prompts[0])
  const [values, setValues] = useState<string[]>(p.kind === 'input' ? p.fields.map(() => '') : [])
  const [remember, setRemember] = useState(false)
  const reply = (ok: boolean): void => {
    useApp.setState((s) => ({ prompts: s.prompts.filter((x) => x.id !== p.id) }))
    void api.promptReply(p.id, ok ? { values, remember } : null)
  }
  if (p.kind === 'hostkey') {
    return (
      <Modal title={p.previous ? '호스트 키가 바뀌었습니다' : `"${p.hostLabel}"에 처음 접속합니다`} onClose={() => reply(false)}>
        <p>
          {p.previous
            ? '서버를 다시 설치했을 수도 있지만, 누군가 연결을 가로채고 있을 수도 있습니다. 서버 관리자에게 새 지문을 확인하기 전에는 계속하지 마세요.'
            : '아래 지문이 서버의 실제 지문과 같은지 확인하세요. 신뢰하면 다음부터는 묻지 않습니다.'}
        </p>
        <dl className="facts">
          <dt>주소</dt><dd>{p.address}</dd>
          <dt>키 종류</dt><dd>{p.keyType}</dd>
          {p.previous && <><dt>이전 지문</dt><dd>{p.previous}</dd></>}
          <dt>{p.previous ? '새 지문' : '지문'}</dt><dd>{p.fingerprint}</dd>
        </dl>
        <footer>
          <button autoFocus onClick={() => reply(false)}>접속 중단</button>
          <button className={p.previous ? 'danger' : 'primary'} onClick={() => reply(true)}>{p.previous ? '새 키로 바꾸고 접속' : '신뢰하고 접속'}</button>
        </footer>
      </Modal>
    )
  }
  return (
    <Modal title={`${p.hostLabel}: ${p.title}`} onClose={() => reply(false)}>
      <form onSubmit={(e) => (e.preventDefault(), reply(true))}>
        {p.message && <p>{p.message}</p>}
        {p.fields.map((f, i) => (
          <Field key={i} label={f.label}>
            <input
              autoFocus={i === 0} type={f.echo ? 'text' : 'password'} value={values[i]}
              onChange={(e) => setValues(values.map((v, j) => (j === i ? e.target.value : v)))}
            />
          </Field>
        ))}
        {p.canRemember && (
          <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> {p.rememberIn ? `"${p.rememberIn}" 인증 템플릿에 암호화해 저장 (연결된 호스트가 함께 사용)` : '이 기기에 암호화해 저장'}</label>
        )}
        <footer>
          <button type="button" onClick={() => reply(false)}>취소</button>
          <button className="primary">계속</button>
        </footer>
      </form>
    </Modal>
  )
}
