import { BaseEdge, SmoothStepEdge, type EdgeProps } from '@xyflow/react'
import { labelPoint, roundedPath, stepPoints } from './route'

/** 정렬한 연결선. 정해 둔 자리에서 직각으로 꺾는다. 항목을 끄는 동안 그 길로 이을 수 없으면 기본 직각 선으로 그린다. */
export function GridEdge(props: EdgeProps) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, label, style, markerStart, markerEnd } = props
  const points = stepPoints({ x: sourceX, y: sourceY, side: sourcePosition }, { x: targetX, y: targetY, side: targetPosition }, Number(data?.bend ?? 0))
  if (!points) return <SmoothStepEdge {...props} />
  const at = labelPoint(points)
  return <BaseEdge id={id} path={roundedPath(points)} label={label} labelX={at.x} labelY={at.y} style={style} markerStart={markerStart} markerEnd={markerEnd} />
}
