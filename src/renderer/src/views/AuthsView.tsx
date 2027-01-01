import { KeyRound, Pencil, Plus } from 'lucide-react'
import { useState } from 'react'
import type { AuthKind, AuthTemplate, AuthTemplateView, Host } from '../../../shared/types'
import { api, attempt, confirm, reloadHosts, usePick } from '../store'
import { Drawer, Field, Segmented } from '../ui'

export const AUTH_LABEL: Record<AuthKind, string> = { auto: '자동', password: '비밀번호', key: '개인 키' }
/** 호스트의 인증 방식. 어느 것으로 로그인하는지 알 수 있게 연결한 로그인 정보나 키 파일의 이름을 덧붙인다. */
export const authText = (h: Host, auths: AuthTemplate[]): string => {
  const source = auths.find((a) => a.id === h.authId)?.name ?? (h.auth === 'key' ? h.keyPath?.split(/[\\/]/).pop() : undefined)
  return AUTH_LABEL[h.auth] + (source ? ` (${source})` : '')
}
const summary = (a: AuthTemplate): string => [a.username ?? '사용자 이름은 호스트마다', AUTH_LABEL[a.auth], a.keyPath].filter(Boolean).join(' · ')

export interface AuthFieldsValue {
  auth: AuthKind
  keyPath: string
  secret: string
  /** 저장된 값을 지운다. */
  clear: boolean
}
/** 저장할 때 보낼 비밀. 건드리지 않았으면 비워서 저장된 값을 유지한다. */
export const secretInput = ({ auth, secret, clear }: AuthFieldsValue): { password?: string | null; passphrase?: string | null } =>
  auth !== 'auto' && (secret || clear) ? { [auth === 'key' ? 'passphrase' : 'password']: secret || null } : {}

/** 호스트와 인증 템플릿이 함께 쓰는 인증 방식 입력란 */
export function AuthFields({ value: f, onChange, stored }: { value: AuthFieldsValue; onChange(patch: Partial<AuthFieldsValue>): void; stored?: { hasPassword: boolean; hasPassphrase: boolean } }) {
  const { canStoreSecrets } = usePick('canStoreSecrets')
  const saved = !f.clear && (f.auth === 'password' ? stored?.hasPassword : stored?.hasPassphrase)
  return (
    <>
      <div className="field"><span>인증 방식</span>
        <Segmented label="인증 방식" value={f.auth} onChange={(auth) => onChange({ auth, secret: '', clear: false })} options={[['auto', AUTH_LABEL.auto], ['password', AUTH_LABEL.password], ['key', AUTH_LABEL.key]]} />
        {f.auth === 'auto' && <small>SSH 에이전트와 ~/.ssh의 기본 키를 차례로 시도하고, 필요하면 비밀번호를 묻습니다.</small>}
      </div>
      {f.auth === 'key' && (
        <div className="row">
          <Field label="개인 키 파일"><input spellCheck={false} placeholder="~/.ssh/id_ed25519" value={f.keyPath} onChange={(e) => onChange({ keyPath: e.target.value })} /></Field>
          <button type="button" className="align-end" onClick={() => void api.pickKeyFile().then((p) => p && onChange({ keyPath: p }))}><KeyRound size={14} /> 찾기</button>
        </div>
      )}
      {f.auth !== 'auto' && (
        <>
          <Field label={f.auth === 'password' ? '비밀번호' : '개인 키 암호'} hint={canStoreSecrets ? '운영체제 키체인으로 암호화해 저장합니다. 비워 두면 접속할 때 묻습니다.' : '이 시스템에는 안전한 저장소가 없어 접속할 때마다 묻습니다.'}>
            <input type="password" disabled={!canStoreSecrets} placeholder={saved ? '저장됨. 바꾸려면 새로 입력' : ''} value={f.secret} onChange={(e) => onChange({ secret: e.target.value })} />
          </Field>
          {saved && <button type="button" className="link" onClick={() => onChange({ clear: true })}>저장된 값 지우기</button>}
        </>
      )}
    </>
  )
}

/** 호스트 편집 창에서 템플릿을 고른다. */
export function AuthSelect({ value, onChange }: { value: string; onChange(id: string): void }) {
  const { auths } = usePick('auths')
  const picked = auths.find((a) => a.id === value)
  return (
    <Field label="로그인 정보" hint={picked ? `${summary(picked)}. 로그인 정보를 고치면 이 호스트에도 반영됩니다.` : auths.length ? undefined : '왼쪽 "로그인 정보" 메뉴에 등록해 두면 여기서 고를 수 있습니다.'}>
      <select value={picked ? value : ''} disabled={!auths.length} onChange={(e) => onChange(e.target.value)}>
        <option value="">사용 안 함 (직접 입력)</option>
        {auths.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </Field>
  )
}

export function AuthsView() {
  const { auths, hosts } = usePick('auths', 'hosts')
  const [editing, setEditing] = useState<string | null>(null)
  const current = auths.find((a) => a.id === editing)
  return (
    <>
      <main className="page">
        <div className="toolbar">
          <h1>로그인 정보</h1><span className="grow" />
          <button className="primary" onClick={() => setEditing('new')}><Plus size={15} /> 로그인 정보 추가</button>
        </div>
        {!auths.length && (
          <div className="empty">
            <h2>로그인 정보가 없습니다</h2>
            <p>자주 쓰는 사용자 이름과 비밀번호, 개인 키를 등록해 두고 호스트를 추가할 때 고를 수 있습니다.</p>
          </div>
        )}
        <ul className="rows">
          {[...auths].sort((a, b) => a.name.localeCompare(b.name, 'ko')).map((a) => {
            const users = hosts.filter((h) => h.authId === a.id).map((h) => h.label)
            const stored = a.auth === 'password' ? (a.hasPassword ? '비밀번호 저장됨' : '접속할 때 입력') : a.auth === 'key' && a.hasPassphrase ? '키 암호 저장됨' : ''
            return (
              <li key={a.id}>
                <KeyRound size={16} />
                <div className="grow">
                  <b>{a.name}</b>
                  <div className="route"><code>{summary(a)}</code></div>
                </div>
                {stored && <span className="muted">{stored}</span>}
                <span className="muted" title={users.join(', ')}>호스트 {users.length}개</span>
                <button className="icon" aria-label={`${a.name} 편집`} title="편집" aria-pressed={editing === a.id} onClick={() => setEditing(editing === a.id ? null : a.id)}><Pencil size={15} /></button>
              </li>
            )
          })}
        </ul>
      </main>
      {(editing === 'new' || current) && <AuthForm key={editing} template={current} users={hosts.filter((h) => h.authId === editing).length} onClose={() => setEditing(null)} />}
    </>
  )
}

function AuthForm({ template, users, onClose }: { template?: AuthTemplateView; users: number; onClose(): void }) {
  const [name, setName] = useState(template?.name ?? '')
  const [username, setUsername] = useState(template?.username ?? '')
  const [f, setF] = useState<AuthFieldsValue>({ auth: template?.auth ?? 'key', keyPath: template?.keyPath ?? '', secret: '', clear: false })
  const [error, setError] = useState('')

  const save = async (): Promise<void> => {
    try {
      await api.authSave({ id: template?.id, name, username, auth: f.auth, keyPath: f.keyPath, ...secretInput(f) })
      await reloadHosts()
      onClose()
    } catch (err) {
      setError((err as Error).message)
    }
  }
  const remove = async (): Promise<void> => {
    const effect = users ? `연결된 호스트 ${users}개에는 지금의 인증 정보가 그대로 남아 계속 접속할 수 있습니다.` : '저장된 인증 정보가 지워지며 되돌릴 수 없습니다.'
    if (!(await confirm(`"${template!.name}" 로그인 정보를 삭제할까요?`, effect, '삭제'))) return
    if (!(await attempt(api.authDelete(template!.id), '로그인 정보를 삭제했습니다.'))) return
    await reloadHosts()
    onClose()
  }
  return (
    <Drawer title={template ? '로그인 정보 편집' : '로그인 정보 추가'} subject={template && <b>{template.name}</b>} onClose={onClose}>
      <form className="drawer-body" onSubmit={(e) => (e.preventDefault(), void save())}>
        <Field label="이름"><input autoFocus={!template} placeholder="예: 운영 서버 공용 키" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="사용자 이름" hint="비워 두면 호스트마다 정한 사용자 이름을 씁니다."><input spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
        <AuthFields value={f} stored={template} onChange={(patch) => setF({ ...f, ...patch })} />
        {!!users && <p className="muted">저장하면 연결된 호스트 {users}개에 반영됩니다. 이미 열린 연결은 끊기지 않습니다.</p>}
        {error && <p className="error-text" role="alert">{error}</p>}
        <footer>
          {template && <button type="button" className="danger ghost" onClick={() => void remove()}>삭제</button>}
          <span className="grow" /><button className="primary">저장</button>
        </footer>
      </form>
    </Drawer>
  )
}
