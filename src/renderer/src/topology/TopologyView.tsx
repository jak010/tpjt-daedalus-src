import { Boxes, GripVertical, LayoutGrid, PanelLeftClose, PanelLeftOpen, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { ReactFlowProvider } from '@xyflow/react'
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import type { HostView, ShapeIcon } from '../../../shared/types'
import { removeTopology, renameTopology, useApp, usePick } from '../store'
import { Segmented, StatusDot } from '../ui'
import { byGroup, topologySections } from '../order'
import { matchHost } from '../views/HostsView'
import { SaveStatus } from './SaveStatus'
import { Editor } from './Editor'
import { colorHex } from '../colors'
import { Gallery } from './Gallery'
import { GroupTopologyDialog, MoveTopologyDialog, NewTopologyDialog } from './GroupTopologyDialog'
import { DRAG_MIME, SHAPES, type DragItem } from './nodes'

const drag = (item: DragItem) => (e: DragEvent): void => {
  e.dataTransfer.setData(DRAG_MIME, JSON.stringify(item))
  e.dataTransfer.effectAllowed = 'copy'
}

export function TopologyView() {
  const { topologies, topologyId, groups } = usePick('topologies', 'topologyId', 'groups')
  const [dialog, setDialog] = useState<'new' | 'create' | 'move' | null>(null)
  const current = topologies.find((t) => t.id === topologyId)
  const [insert, setInsert] = useState<{ item: DragItem } | null>(null)

  const tabs = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // scrollIntoView가 돌려주는 값을 React가 정리 함수로 받지 않도록 중괄호로 감싼다.
    tabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [topologyId, topologies])

  const group = groups.find((g) => g.id === current?.groupId)
  const close = (): void => setDialog(null)
  const creating = dialog === 'new' ? <NewTopologyDialog group={group?.id} onClose={close} />
    : dialog === 'move' && current ? <MoveTopologyDialog topology={current} onClose={close} />
    : dialog === 'create' ? <GroupTopologyDialog initial={group ? [group.id] : []} onClose={close} /> : null
  if (!current && topologies.length) return <><Gallery onNew={() => setDialog('new')} onGroups={() => setDialog('create')} />{creating}</>
  if (!current) {
    return (
      <main className="topology">
        <div className="empty">
          <h2>서버들의 관계를 그려 보세요</h2>
          <p>등록한 호스트를 끌어다 놓고, 그룹으로 묶고, 선으로 이어 구성도를 만들 수 있습니다.</p>
          <button className="primary" onClick={() => setDialog('new')}><Plus size={15} /> 토폴로지 만들기</button>
          {!!groups.length && <button onClick={() => setDialog('create')}><Boxes size={15} /> 그룹으로 만들기</button>}
        </div>
        {creating}
      </main>
    )
  }
  return (
    <main className="topology">
      <div className="topo-tabs">
        <button className="quiet" title="모든 토폴로지를 미리보기로 봅니다" onClick={() => useApp.setState({ topologyId: null })}><LayoutGrid size={15} /> 갤러리</button>
        <button className="icon" aria-label="새 토폴로지" title="새 토폴로지" onClick={() => setDialog('new')}><Plus size={16} /></button>
        <button className="quiet" disabled={!groups.length} onClick={() => setDialog('create')}><Boxes size={15} /> 그룹으로 만들기</button>
        <span className="grow" />
          <SaveStatus topology={current} />
          <button className="link" onClick={() => void renameTopology(current)}>이름 바꾸기</button>
          <button className="icon" aria-label="토폴로지 삭제" title="토폴로지 삭제" onClick={() => void removeTopology(current)}><Trash2 size={15} /></button>
        <div className="topo-row">
          {!!groups.length && (
            <button className="quiet topo-group" aria-label="그룹 바꾸기" title="이 토폴로지가 속한 그룹입니다. 누르면 바꿉니다" onClick={() => setDialog('move')}>
              {group && <span className="swatch" style={{ background: colorHex(group.color) }} />}{group?.name ?? '그룹 없음'}
            </button>
          )}
          <div ref={tabs} className="topo-list" role="tablist" aria-label="토폴로지 목록">
            {topologySections(topologies, groups).find((s) => s.items.includes(current))!.items.map((t) => (
              <button key={t.id} role="tab" aria-selected={t.id === topologyId} title="더블클릭하면 이름을 바꿉니다"
                onClick={() => useApp.setState({ topologyId: t.id })} onDoubleClick={() => void renameTopology(t)}>
                {t.id === topologyId && <Pencil size={13} aria-hidden />}{t.name}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="topo-body">
        <Palette onInsert={(item) => setInsert({ item })} />
        <ReactFlowProvider key={current.id}>
          <Editor topology={current} insert={insert} onInserted={() => setInsert(null)} />
        </ReactFlowProvider>
      </div>
      {creating}
    </main>
  )
}

function Palette({ onInsert }: { onInsert(item: DragItem): void }) {
  const { hosts, groups: hostGroups, order } = usePick('hosts', 'groups', 'order')
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<'all' | 'used'>('all')
  const [folded, setFolded] = useState(localStorage.getItem('paletteFolded') === 'on')
  const fold = (): void => {
    localStorage.setItem('paletteFolded', folded ? 'off' : 'on')
    setFolded(!folded)
  }
  const groups = useMemo(
    () => byGroup(hosts.filter((h) => matchHost(h, query) && (scope === 'all' || h.lastConnectedAt)), hostGroups, order),
    [hosts, hostGroups, order, query, scope]
  )
  const row = (h: HostView) => (
    <li key={h.id} draggable onDragStart={drag({ kind: 'host', id: h.id })} data-host={h.label}>
      <GripVertical size={13} className="grip" /><StatusDot hostId={h.id} />
      <span className="ellipsis grow" title={`${h.username}@${h.address}`}>{h.label}</span>
      <button className="icon" aria-label={`${h.label} 캔버스에 추가`} title="캔버스에 추가 (상자를 골라 두면 그 안에 넣습니다)" onClick={() => onInsert({ kind: 'host', id: h.id })}><Plus size={13} /></button>
    </li>
  )
  return (
    <aside className={`palette${folded ? ' folded' : ''}`} aria-label="추가할 항목">
      <button className="palette-fold" aria-expanded={!folded} aria-label={folded ? '호스트 추가 영역 펼치기' : '호스트 추가 영역 접기'} title={folded ? '호스트 추가 펼치기' : '접기'} onClick={fold}>
        {folded ? <PanelLeftOpen size={16} /> : <>호스트 추가<PanelLeftClose size={16} /></>}
      </button>
      {!folded && <>
      <label className="search"><Search size={14} /><input placeholder="호스트 찾기" aria-label="호스트 찾기" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      <Segmented<'all' | 'used'> label="호스트 범위" value={scope} onChange={setScope} options={[['all', '전체'], ['used', '접속한 적 있음']]} />
      <div className="palette-hosts">
        {!groups.length && <p className="muted">{!hosts.length ? '홈의 호스트 메뉴에서 먼저 서버를 등록하세요.' : scope === 'used' && !query ? '아직 접속한 호스트가 없습니다.' : '찾는 호스트가 없습니다.'}</p>}
        {groups.map(([name, list]) => (
          <section key={name}>
            {name ? (
              <h4 draggable onDragStart={drag({ kind: 'hosts', name })} title="끌어다 놓으면 그룹째 추가됩니다" data-host-group={name}>
                <GripVertical size={13} className="grip" /><span className="swatch" style={{ background: colorHex(hostGroups.find((g) => g.name === name)?.color ?? 'slate') }} /><span className="ellipsis grow">{name}</span><span className="count">{list.length}</span>
                <button className="icon" aria-label={`${name} 그룹째 캔버스에 추가`} title="그룹째 추가" onClick={() => onInsert({ kind: 'hosts', name })}><Plus size={13} /></button>
              </h4>
            ) : groups.length > 1 && <h4 className="plain">그룹 없음</h4>}
            <ul>{list.map(row)}</ul>
          </section>
        ))}
      </div>
      <h4 className="plain">도형</h4>
      <div className="shapes">
        {(Object.keys(SHAPES) as ShapeIcon[]).map((icon) => {
          const [label, Icon] = SHAPES[icon]
          return <button key={icon} draggable onDragStart={drag({ kind: 'shape', icon })} onClick={() => onInsert({ kind: 'shape', icon })} title={label}><Icon size={15} /> <span className="ellipsis">{label}</span></button>
        })}
      </div>
      </>}
    </aside>
  )
}
