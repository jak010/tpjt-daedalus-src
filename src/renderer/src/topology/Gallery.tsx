import { Boxes, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Topology } from '../../../shared/types'
import { colorHex } from '../colors'
import { topologySections } from '../order'
import { removeTopology, renameTopology, useApp, usePick } from '../store'
import { Segmented } from '../ui'
import { TopologyPreview } from './Preview'
import { when } from './SaveStatus'

/** 토폴로지 메뉴의 첫 화면. 모든 그림을 미리보기로 보여주고, 누르면 편집 화면을 연다. */
export function Gallery({ onNew, onGroups }: { onNew(): void; onGroups(): void }) {
  const { topologies, groups, hosts, order, worked, saves } = usePick('topologies', 'groups', 'hosts', 'order', 'worked', 'saves')
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<'all' | 'worked'>('all')
  const working = topologies.filter((t) => worked.includes(t.id)).length
  const only = scope === 'worked' && working > 0
  const sections = useMemo(() => {
    const q = query.trim().toLowerCase()
    const name = new Map([...groups, ...hosts.map((h) => ({ id: h.id, name: h.label }))].map((x) => [x.id, x.name]))
    const words = (t: Topology): (string | undefined)[] => [t.name, name.get(t.groupId ?? ''), ...t.nodes.map((n) => (n.type === 'host' ? name.get(n.data.hostId) : undefined) ?? n.data.label)]
    const found = topologies.filter((t) => (!only || worked.includes(t.id)) && (!q || words(t).some((w) => w?.toLowerCase().includes(q))))
    return topologySections(found.sort((a, b) => b.updatedAt - a.updatedAt), groups, order)
  }, [topologies, groups, hosts, order, worked, query, only])

  return (
    <main className="page gallery">
      <div className="toolbar">
        <h1>토폴로지</h1>
        {working > 0 && <Segmented<'all' | 'worked'> label="볼 토폴로지" value={only ? 'worked' : 'all'} onChange={setScope} options={[['all', `전체 ${topologies.length}`], ['worked', `최근 수정 ${working}`]]} />}
        <span className="grow" />
        <label className="search corner"><Search size={15} /><input placeholder="이름, 그룹, 호스트로 찾기" aria-label="토폴로지 찾기" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} /></label>
        {!!groups.length && <button onClick={onGroups}><Boxes size={15} /> 그룹으로 만들기</button>}
        <button className="primary" onClick={onNew}><Plus size={15} /> 새 토폴로지</button>
      </div>
      {!sections.length && <p className="muted">"{query}"에 맞는 토폴로지가 없습니다.</p>}
      {sections.map(({ group, items }) => (
        <section key={group?.id ?? ''} aria-label={group?.name ?? '그룹 없음'}>
          {(group || sections.length > 1) && (
            <h3>{group && <span className="swatch" style={{ background: colorHex(group.color) }} />}{group?.name ?? '그룹 없음'} <span className="count">{items.length}</span></h3>
          )}
          <div className="gallery-cards">
            {items.map((t) => (
              <article key={t.id} className="gallery-card" aria-label={t.name}>
                <TopologyPreview thumb topology={t} onOpen={() => useApp.setState({ topologyId: t.id })} />
                <div className="gallery-info">
                  <div>
                    <b>{t.name}</b>{worked.includes(t.id) && <span className="working" title="앱을 켠 뒤로 고친 그림입니다">최근 수정</span>}
                    {saves[t.id]?.state === 'failed' && <span className="working failed" title="파일에 저장하지 못했습니다. 열어서 다시 저장하세요.">저장 안 됨</span>}
                    <p className="muted">호스트 {t.nodes.filter((n) => n.type === 'host').length}개{t.updatedAt > 0 && `, ${when(t.updatedAt, '오늘 ')} 수정`}</p>
                  </div>
                  <button className="icon" aria-label={`${t.name} 이름 바꾸기`} title="이름 바꾸기" onClick={() => void renameTopology(t)}><Pencil size={15} /></button>
                  <button className="icon" aria-label={`${t.name} 삭제`} title="삭제" onClick={() => void removeTopology(t)}><Trash2 size={15} /></button>
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}
    </main>
  )
}
