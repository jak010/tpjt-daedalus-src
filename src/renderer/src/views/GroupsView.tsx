import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Network, Pencil, Plus, Search, StickyNote } from 'lucide-react'
import { useEffect, useState } from 'react'
import { osOf, type HostGroup, type HostView } from '../../../shared/types'
import { colorHex, ColorPicker, customColors, memoStyle } from '../colors'
import { api, attempt, confirm, openTerminal, reloadHosts, useApp, usePick } from '../store'
import { GroupTopologyDialog } from '../topology/GroupTopologyDialog'
import { Drawer, Field, Popover, StatusDot, StatusText } from '../ui'
import { groupAreas } from '../topology/graph'
import { TopologyPreview } from '../topology/Preview'
import { byOrder } from '../order'
import { dragItem, dropItem, Grip, OrderMenu, type Sortable } from './Sortable'
import { AreaBox, HostActions, hostAddress, HostForm, holdHost, Tags } from './HostsView'

/** 펼쳐 둔 그룹은 앱을 다시 켜도 유지한다. */
function loadOpen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem('openGroups') ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

export function GroupsView() {
  const { groups, hosts, topologies, order } = usePick('groups', 'hosts', 'topologies', 'order')
  const manual = order === 'manual'
  const [editing, setEditing] = useState<{ group?: HostGroup } | { host: HostView } | null>(null)
  const editingId = editing && 'host' in editing ? editing.host.id : undefined
  const [drawing, setDrawing] = useState<string | null>(null)
  const [open, setOpen] = useState(loadOpen)
  useEffect(() => localStorage.setItem('openGroups', JSON.stringify([...open])), [open])
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const found = byOrder(groups.filter((g) => g.name.toLowerCase().includes(q)), (g) => g.name, order)
  const allOpen = found.every((g) => open.has(g.id))
  const toggle = (id: string): void => {
    const next = new Set(open)
    if (!next.delete(id)) next.add(id)
    setOpen(next)
  }
  const show = (topologyId: string): void => useApp.setState({ view: 'topology', topologyId })
  const label = (id?: string): string | undefined => hosts.find((h) => h.id === id)?.label

  return (
    <>
      <main className="page">
        <div className="toolbar">
          <h1>그룹</h1>
          <span className="grow" />
          {!!groups.length && <OrderMenu />}
          <label className="search corner"><Search size={15} /><input placeholder="그룹 이름으로 찾기" aria-label="그룹 찾기" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} /></label>
          {!!found.length && (
            <button className="square" data-tip={allOpen ? '모두 접기' : '모두 펼치기'} aria-label={allOpen ? '모두 접기' : '모두 펼치기'} onClick={() => {
              // 찾은 그룹만 접거나 펼치고, 보이지 않는 그룹은 그대로 둔다.
              const next = new Set(open)
              for (const g of found) allOpen ? next.delete(g.id) : next.add(g.id)
              setOpen(next)
            }}>
              {allOpen ? <ChevronsDownUp size={16} /> : <ChevronsUpDown size={16} />}
            </button>
          )}
          <button className="primary square" data-tip="그룹 추가" aria-label="그룹 추가" onClick={() => setEditing({})}><Plus size={16} /></button>
        </div>
        {!groups.length && <div className="empty"><h2>그룹이 없습니다</h2><p>호스트를 서비스나 환경별로 묶고, 그룹을 바탕으로 토폴로지를 만들 수 있습니다.</p></div>}
        {!!groups.length && !found.length && <p className="muted">"{query}"에 맞는 그룹이 없습니다.</p>}
        <div className="folds">
          {found.map((g) => {
            const members = byOrder(hosts.filter((h) => h.group === g.name), (h) => h.label, order)
            const linked = topologies.filter((t) => t.groupIds?.includes(g.id))
            const isOpen = open.has(g.id)
            const sort: Sortable | undefined = manual && found.length > 1 ? { kind: 'groups', id: g.id, scope: '', siblings: found.map((x) => x.id) } : undefined
            return (
              <section key={g.id} data-group-row={g.name} {...dropItem(sort, 'y')}>
                <div className="fold-head" {...dragItem(sort)}>
                  <button className="fold-toggle" aria-expanded={isOpen} aria-controls={`members-${g.id}`} onClick={() => toggle(g.id)}>
                    <ChevronRight size={16} className="chevron" />
                    <span className="swatch" style={{ background: colorHex(g.color) }} />
                    <b className="ellipsis">{g.name}</b> <span className="count">호스트 {members.length}개{linked.length > 0 && `, 토폴로지 ${linked.length}개`}</span>
                  </button>
                  <button className="icon" aria-label={`${g.name} 편집`} data-tip="그룹 편집" onClick={() => setEditing({ group: g })}><Pencil size={15} /></button>
                  {linked.length === 0 && <button onClick={() => setDrawing(g.id)}><Network size={14} /> 토폴로지 만들기</button>}
                  {linked.length === 1 && <button title={linked[0].name} onClick={() => show(linked[0].id)}><Network size={14} /> 토폴로지로 이동</button>}
                  {linked.length > 1 && (
                    <Popover wide label={`${g.name} 토폴로지로 이동`} trigger={<><Network size={14} /> 토폴로지로 이동 <ChevronDown size={13} /></>}>
                      {() => <div className="menu">{linked.map((t) => <button key={t.id} onClick={() => show(t.id)}>{t.name}</button>)}</div>}
                    </Popover>
                  )}
                  <Grip item={sort} label={`${g.name} 그룹`} />
                </div>
                {isOpen && linked.length > 0 && (
                  <div className="previews" role="group" aria-label={`${g.name} 연관 토폴로지`}>
                    {linked.map((t) => <TopologyPreview key={t.id} topology={t} onOpen={() => show(t.id)} />)}
                  </div>
                )}
                <div id={`members-${g.id}`} className="members" hidden={!isOpen}>
                  {groupAreas(members, members, topologies, g.id).map(({ area, hosts: some }) => (
                    <AreaBox key={area?.id ?? ''} area={area}>
                      <ul>
                        {some.map((h) => {
                          const place: Sortable | undefined = manual && some.length > 1 ? { kind: 'hosts', id: h.id, scope: `${g.id}/${area?.id ?? ''}`, siblings: some.map((x) => x.id) } : undefined
                          return (
                          <li key={h.id} {...dragItem(place)} {...dropItem(place, 'y')} data-host-id={h.id} aria-current={h.id === editingId || undefined} onDoubleClick={() => openTerminal(h.id)}>
                            <StatusDot hostId={h.id} />
                            <span className="who"><span className="ellipsis name" title={h.label}>{h.label}</span><Tags tags={h.tags} /></span>
                            <code className="ellipsis grow" title={hostAddress(h)}>{hostAddress(h)}</code>
                            <StatusText hostId={h.id} />
                            {osOf(h) && <span className="os ellipsis" title={osOf(h)}>{osOf(h)}</span>}
                            {h.memo && <span className="memo-mark" style={memoStyle(h.memoColor)} role="img" aria-label={`메모: ${h.memo}`} title={h.memo}><StickyNote size={14} /></span>}
                            {h.jumpHostId && <span className="tag via">{label(h.jumpHostId)} 경유</span>}
                            <HostActions host={h} sort={place} editing={h.id === editingId} onEdit={() => holdHost(h.id, () => setEditing(h.id === editingId ? null : { host: h }))} />
                          </li>
                          )
                        })}
                      </ul>
                    </AreaBox>
                  ))}
                  {!members.length && <p className="muted">속한 호스트가 없습니다. 그룹 편집에서 추가하세요.</p>}
                </div>
              </section>
            )
          })}
        </div>
      </main>
      {editing && ('host' in editing
        ? <HostForm key={editing.host.id} host={editing.host} onClose={() => holdHost(editingId, () => setEditing(null))} />
        : <GroupForm key={editing.group?.id ?? 'new'} group={editing.group} onClose={() => setEditing(null)} />)}
      {drawing && <GroupTopologyDialog initial={[drawing]} onClose={() => setDrawing(null)} />}
    </>
  )
}

function GroupForm({ group, onClose }: { group?: HostGroup; onClose(): void }) {
  const { hosts, groups } = usePick('hosts', 'groups')
  const [name, setName] = useState(group?.name ?? '')
  const [color, setColor] = useState(group?.color ?? 'blue')
  const [members, setMembers] = useState(new Set(hosts.filter((h) => group && h.group === group.name).map((h) => h.id)))
  const [error, setError] = useState('')

  const save = async (): Promise<void> => {
    try {
      await api.groupSave({ id: group?.id, name, color, hostIds: [...members] })
      await reloadHosts()
      onClose()
    } catch (err) {
      setError((err as Error).message)
    }
  }
  const remove = async (): Promise<void> => {
    if (!(await confirm(`"${group!.name}" 그룹을 삭제할까요?`, '호스트와 토폴로지 그림은 남고, 그룹 소속과 연관만 없어집니다.', '삭제'))) return
    if (!(await attempt(api.groupDelete(group!.id), '그룹을 삭제했습니다.'))) return
    useApp.setState((s) => ({ topologies: s.topologies.map((t) => ({ ...t, groupIds: t.groupIds?.filter((id) => id !== group!.id) })) }))
    await reloadHosts()
    onClose()
  }
  return (
    <Drawer title={group ? '그룹 편집' : '그룹 추가'} onClose={onClose}>
      <form className="drawer-body" onSubmit={(e) => (e.preventDefault(), void save())}>
        <Field label="그룹 이름"><input autoFocus={!group} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <ColorPicker label="색" value={color} used={customColors(groups.map((g) => g.color))} onChange={setColor} />
        <div className="field"><span>호스트</span>
          <div className="pick-list" role="group" aria-label="호스트">
            {hosts.map((h) => (
              <label key={h.id} className="check">
                <input type="checkbox" checked={members.has(h.id)} onChange={() => {
                  const next = new Set(members)
                  if (!next.delete(h.id)) next.add(h.id)
                  setMembers(next)
                }} />
                <span className="ellipsis">{h.label}</span>
                {h.group && h.group !== group?.name && <span className="muted">{members.has(h.id) ? `${h.group}에서 옮김` : h.group}</span>}
              </label>
            ))}
            {!hosts.length && <p className="muted center">등록된 호스트가 없습니다.</p>}
          </div>
          <small>호스트는 한 그룹에만 속합니다.</small>
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
        <footer>
          {group && <button type="button" className="danger ghost" onClick={() => void remove()}>삭제</button>}
          <span className="grow" /><button className="primary">저장</button>
        </footer>
      </form>
    </Drawer>
  )
}
