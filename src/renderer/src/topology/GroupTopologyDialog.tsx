import { useState } from 'react'
import type { Topology } from '../../../shared/types'
import { colorHex } from '../colors'
import { putTopology, useApp, usePick } from '../store'
import { Field, Modal } from '../ui'
import { buildFromGroups, toDocument } from './graph'

/** topology가 있으면 연관 그룹만 바꾸고, 없으면 고른 그룹으로 새 그림을 만든다. */
export function GroupTopologyDialog({ topology, initial, onClose }: { topology?: Topology; initial: string[]; onClose(): void }) {
  const { groups, hosts } = usePick('groups', 'hosts')
  const [picked, setPicked] = useState(new Set(initial))
  const [name, setName] = useState('')
  const [jumps, setJumps] = useState(true)
  const chosen = groups.filter((g) => picked.has(g.id))
  const autoName = `${chosen.map((g) => g.name).join(', ') || '그룹'} 구성도`

  const save = (): void => {
    const groupIds = chosen.map((g) => g.id)
    if (topology) {
      const latest = useApp.getState().topologies.find((t) => t.id === topology.id)
      if (latest) putTopology({ ...latest, groupIds, updatedAt: Date.now() })
    } else {
      const { nodes, edges } = buildFromGroups(chosen, hosts, jumps)
      const id = crypto.randomUUID()
      putTopology({ id, name: name.trim() || autoName, groupIds, ...toDocument(nodes, edges), updatedAt: Date.now() })
      useApp.setState({ topologyId: id, view: 'topology' })
    }
    onClose()
  }
  return (
    <Modal title={topology ? '연관 그룹' : '그룹으로 토폴로지 만들기'} onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), save())}>
        <p>{topology
          ? '연관 그룹에 호스트가 추가되면 그림에 빠진 호스트를 알려 줍니다. 지금 그림은 바뀌지 않습니다.'
          : '고른 그룹의 호스트를 배치해 시작할 그림을 만듭니다. 만든 뒤에는 자유롭게 고칠 수 있습니다.'}</p>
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
        {!topology && (
          <>
            <Field label="토폴로지 이름"><input value={name} placeholder={autoName} onChange={(e) => setName(e.target.value)} /></Field>
            <label className="check"><input type="checkbox" checked={jumps} onChange={(e) => setJumps(e.target.checked)} /> 점프 호스트 관계를 선으로 잇기</label>
          </>
        )}
        <footer>
          <button type="button" onClick={onClose}>취소</button>
          <button className="primary" disabled={!topology && !chosen.length}>{topology ? '저장' : '만들기'}</button>
        </footer>
      </form>
    </Modal>
  )
}
