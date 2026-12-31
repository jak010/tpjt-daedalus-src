import { Handle, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react'
import { Boxes, Cloud, Cog, Database, HardDrive, Server, ServerOff, Shield, StickyNote, User, type LucideIcon } from 'lucide-react'
import { osOf, type Color, type GroupNodeDoc, type HostNodeDoc, type ShapeIcon, type ShapeNodeDoc } from '../../../shared/types'
import { createContext, useContext } from 'react'
import { useApp } from '../store'
import { colorHex, memoStyle } from '../colors'
import { StatusDot } from '../ui'
import { wrapsAddress } from './graph'

/** 목록에서 캔버스로 끌어올 때 주고받는 데이터 */
export const DRAG_MIME = 'application/x-daedalus-node'
export type DragItem = { kind: 'host'; id: string } | { kind: 'hosts'; name: string } | { kind: 'shape'; icon: ShapeIcon }

export const SHAPES: Record<ShapeIcon, [label: string, icon: LucideIcon]> = {
  server: ['서버', Server],
  internet: ['인터넷', Cloud],
  loadbalancer: ['로드밸런서', Boxes],
  firewall: ['방화벽', Shield],
  database: ['DB', Database],
  storage: ['스토리지', HardDrive],
  service: ['서비스', Cog],
  user: ['사용자', User],
  note: ['메모', StickyNote]
}

/** 노드 안에서 시작하는 변경(크기 조절)을 실행 취소 기록에 남긴다. */
export const RecordContext = createContext<() => void>(() => {})

const SIDES = [Position.Top, Position.Right, Position.Bottom, Position.Left]
/** ConnectionMode.Loose라서 네 방향 모두에서 선을 시작하거나 끝낼 수 있다. */
const Handles = () => SIDES.map((p) => <Handle key={p} id={p} type="source" position={p} />)

const tint = (color?: Color): React.CSSProperties => ({ '--c': color ? colorHex(color) : undefined }) as React.CSSProperties

export function HostNode({ data, selected }: NodeProps<Node<HostNodeDoc['data'], 'host'>>) {
  const host = useApp((s) => s.hosts.find((h) => h.id === data.hostId))
  // 가장 넓은 카드에도 넘치는 주소는 두 줄을 쓰므로 메모는 아이콘만 둔다.
  const room = !!host?.memo && !wrapsAddress(host)
  return (
    <div className={`node host-node${selected ? ' selected' : ''}${host ? '' : ' missing'}`} style={tint(data.color)} title={host ? [`${host.username}@${host.address}`, osOf(host), host.memo, '더블클릭하면 접속합니다'].filter(Boolean).join('\n') : undefined}>
      {host ? <Server size={18} /> : <ServerOff size={18} />}
      <div className="node-text">
        <div className="node-name">
          <b className="ellipsis">{host?.label ?? data.label}</b>
          {host?.memo && !room && <StickyNote size={12} className="node-memo-mark" style={memoStyle(host.memoColor)} aria-label="메모 있음" />}
          {host && <StatusDot hostId={host.id} />}
        </div>
        {/* 카드 폭은 주소에 맞춘다(fitHosts). 그래도 안 들어가면 @ 뒤에서 줄을 바꿔 주소가 잘리지 않게 한다. */}
        <code>{host ? <>{host.username}@<wbr />{host.address}</> : '삭제된 호스트'}</code>
        {room && <span className="node-memo ellipsis" style={memoStyle(host!.memoColor)}>{host!.memo}</span>}
      </div>
      <Handles />
    </div>
  )
}

export function GroupNode({ id, data, selected }: NodeProps<Node<GroupNodeDoc['data'], 'group'>>) {
  return (
    <div className={`group-node${selected ? ' selected' : ''}`} data-group={id} style={tint(data.color)}>
      <NodeResizer onResizeStart={useContext(RecordContext)} isVisible={selected} minWidth={160} minHeight={100} />
      <div className="group-label ellipsis">{data.label}</div>
      <Handles />
    </div>
  )
}

export function ShapeNode({ data, selected }: NodeProps<Node<ShapeNodeDoc['data'], 'shape'>>) {
  const Icon = SHAPES[data.icon][1]
  const note = data.icon === 'note'
  return (
    <div className={`node shape-node${note ? ' note' : ''}${selected ? ' selected' : ''}`} style={tint(data.color)}>
      <NodeResizer onResizeStart={useContext(RecordContext)} isVisible={selected} minWidth={90} minHeight={40} />
      {!note && <Icon size={17} />}
      <span className={note ? 'note-text' : 'ellipsis'}>{data.label}</span>
      <Handles />
    </div>
  )
}
