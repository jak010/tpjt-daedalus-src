import { Trash2 } from 'lucide-react'
import { api, attempt, confirm, useApp } from '../store'

export function KnownHostsView() {
  const list = useApp((s) => s.knownHosts)
  const remove = async (id: string, address: string): Promise<void> => {
    if (!(await confirm(`${address}의 키를 지울까요?`, '다음에 접속할 때 지문을 다시 확인합니다.', '지우기'))) return
    if (await attempt(api.knownHostDelete(id))) useApp.setState((s) => ({ knownHosts: s.knownHosts.filter((k) => k.id !== id) }))
  }
  return (
    <main className="page">
      <div className="toolbar"><h1>알려진 호스트</h1></div>
      {!list.length && <div className="empty"><h2>신뢰한 서버가 없습니다</h2><p>서버에 처음 접속하면서 확인한 키가 여기에 쌓입니다.</p></div>}
      <ul className="rows">
        {list.map((k) => (
          <li key={k.id}>
            <div className="grow">
              <b>{k.address}:{k.port}</b>{k.via && <span className="tag via">{k.via} 경유</span>}
              <div className="route"><code>{k.keyType} {k.fingerprint}</code></div>
            </div>
            <span className="muted">{new Date(k.addedAt).toLocaleDateString('ko-KR')}</span>
            <button className="icon" aria-label={`${k.address} 키 지우기`} title="지우기" onClick={() => void remove(k.id, k.address)}><Trash2 size={15} /></button>
          </li>
        ))}
      </ul>
    </main>
  )
}
