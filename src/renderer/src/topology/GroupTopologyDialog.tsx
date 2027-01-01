import { useState } from 'react'
import type { Topology } from '../../../shared/types'
import { colorHex } from '../colors'
import { createTopology, putTopology, useApp, usePick } from '../store'
import { Field, Modal } from '../ui'
import { buildFromGroups, toDocument } from './graph'

function GroupSelect({ label = '그룹', hint, value, onChange }: { label?: string; hint?: string; value: string; onChange(id: string): void }) {
  const { groups } = usePick('groups')
  return (
    <Field label={label} hint={hint}>
      <select value={value} disabled={!groups.length} onChange={(e) => onChange(e.target.value)}>
        <option value="">그룹 없음</option>
        {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select>
    </Field>
  )
}

/** 토폴로지가 속한 그룹을 바꾼다. */
export function MoveTopologyDialog({ topology, onClose }: { topology: Topology; onClose(): void }) {
  const [groupId, setGroupId] = useState(topology.groupId ?? '')
  return (
    <Modal title="그룹 바꾸기" onClose={onClose}>
      <form onSubmit={(e) => {
        e.preventDefault()
        const latest = useApp.getState().topologies.find((t) => t.id === topology.id)
        if (latest && (latest.groupId ?? '') !== groupId) putTopology({ ...latest, groupId: groupId || undefined, updatedAt: Date.now() })
        onClose()
      }}>
        <GroupSelect hint="그룹에 호스트가 추가되면 그림에 빠진 호스트를 알려 줍니다. 지금 그림은 바뀌지 않습니다." value={groupId} onChange={setGroupId} />
        <footer>
          <button type="button" onClick={onClose}>취소</button>
          <button className="primary">저장</button>
        </footer>
      </form>
    </Modal>
  )
}

/** 제목과 그룹을 정해 빈 그림을 만든다. group: 처음에 골라 둘 그룹 */
export function NewTopologyDialog({ group = '', onClose }: { group?: string; onClose(): void }) {
  const { groups } = usePick('groups')
  const [name, setName] = useState('')
  const [groupId, setGroupId] = useState(group)
  return (
    <Modal title="새 토폴로지" onClose={onClose}>
      <form onSubmit={(e) => {
        e.preventDefault()
        if (!name.trim()) return
        createTopology(name.trim(), groupId || undefined)
        onClose()
      }}>
        <Field label="제목"><input autoFocus value={name} placeholder="예: 운영 구성도" onChange={(e) => setName(e.target.value)} /></Field>
        <GroupSelect hint={groups.length ? '만든 뒤에도 바꿀 수 있습니다.' : '등록한 그룹이 없습니다. 나중에 지정할 수 있습니다.'} value={groupId} onChange={setGroupId} />
        <footer>
          <button type="button" onClick={onClose}>취소</button>
          <button className="primary" disabled={!name.trim()}>만들기</button>
        </footer>
      </form>
    </Modal>
  )
}

/** 고른 그룹의 호스트를 배치해 새 그림을 만든다. 그림은 그중 한 그룹에 속한다. */
export function GroupTopologyDialog({ initial, onClose }: { initial: string[]; onClose(): void }) {
  const { groups, hosts } = usePick('groups', 'hosts')
  const [picked, setPicked] = useState(new Set(initial))
  const [name, setName] = useState('')
  const [jumps, setJumps] = useState(true)
  const chosen = groups.filter((g) => picked.has(g.id))
  const [ownerId, setOwnerId] = useState(initial[0])
  const owner = chosen.find((g) => g.id === ownerId) ?? chosen[0]
  const autoName = `${chosen.map((g) => g.name).join(', ') || '그룹'} 구성도`

  const save = (): void => {
    const { nodes, edges } = buildFromGroups(chosen, hosts, jumps)
    const id = crypto.randomUUID()
    putTopology({ id, name: name.trim() || autoName, groupId: owner?.id, ...toDocument(nodes, edges), updatedAt: Date.now() })
    useApp.setState({ topologyId: id, view: 'topology' })
    onClose()
  }
  return (
    <Modal title="그룹으로 토폴로지 만들기" onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), save())}>
        <p>고른 그룹의 호스트를 배치해 시작할 그림을 만듭니다. 만든 뒤에는 자유롭게 고칠 수 있습니다.</p>
        <div className="pick-list" role="group" aria-label="그룹">
          {groups.map((g) => (
            <label key={g.id} className="check">
              <input type="checkbox" checked={picked.has(g.id)} onChange={() => {
                const next = new Set(picked)
                if (!next.delete(g.id)) next.add(g.id)
                setPicked(next)
              }} />
              <span className="swatch" style={{ background: colorHex(g.color) }} /><span className="ellipsis">{g.name}</span>
              <span className="muted">호스트 {hosts.filter((h) => h.group === g.name).length}개</span>
            </label>
          ))}
        </div>
        {chosen.length > 1 && (
          <Field label="속할 그룹" hint="토폴로지는 한 그룹에만 속합니다. 다른 그룹의 호스트도 그림에는 그대로 들어갑니다.">
            <select value={owner.id} onChange={(e) => setOwnerId(e.target.value)}>{chosen.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
          </Field>
        )}
        <Field label="토폴로지 이름"><input value={name} placeholder={autoName} onChange={(e) => setName(e.target.value)} /></Field>
        <label className="check"><input type="checkbox" checked={jumps} onChange={(e) => setJumps(e.target.checked)} /> 점프 호스트 관계를 선으로 잇기</label>
        <footer>
          <button type="button" onClick={onClose}>취소</button>
          <button className="primary" disabled={!chosen.length}>만들기</button>
        </footer>
      </form>
    </Modal>
  )
}
