import { BaseEdge, EdgeText, getBezierPath, getSmoothStepPath, getStraightPath, type EdgeProps } from '@xyflow/react'
import type { EdgeStyle } from '../../../shared/types'
import { colorHex } from '../colors'
import { labelPoint, roundedPath, stepPoints } from './route'

/** 연결선의 모양대로 길과 설명 자리를 구한다. */
function pathOf({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }: EdgeProps, data: EdgeStyle): [path: string, x: number, y: number] {
  const ends = { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }
  if (data.path === 'straight') return getStraightPath(ends).slice(0, 3) as [string, number, number]
  if (data.path === 'curve') return getBezierPath(ends).slice(0, 3) as [string, number, number]
  const points = data.bend === undefined ? undefined : stepPoints({ x: sourceX, y: sourceY, side: sourcePosition }, { x: targetX, y: targetY, side: targetPosition }, data.bend)
  if (!points) return getSmoothStepPath(ends).slice(0, 3) as [string, number, number]
  const at = labelPoint(points)
  return [roundedPath(points), at.x, at.y]
}

/** 선 위로 빛이나 점이 시작에서 끝으로 지나가는 연결선. 움직임은 styles.css의 .edge-motion이 만든다. */
export function MotionEdge(props: EdgeProps) {
  const { id, sourceX, sourceY, targetX, targetY, label, style, markerStart, markerEnd } = props
  const data = props.data as EdgeStyle
  const [path, x, y] = pathOf(props, data)
  // 길이를 100으로 보고 그리므로, 긴 선일수록 오래 걸리게 해 빠르기를 비슷하게 맞춘다.
  const seconds = Math.min(5, Math.max(1.2, Math.hypot(targetX - sourceX, targetY - sourceY) / 140))
  return (
    <>
      <BaseEdge id={id} path={path} style={style} markerStart={markerStart} markerEnd={markerEnd} />
      <path className={`edge-motion ${data.motion}`} d={path} pathLength={100} style={{ stroke: data.motion === 'pulse' ? `color-mix(in srgb, ${colorHex(data.color)} 45%, white)` : colorHex(data.color), animationDuration: `${seconds.toFixed(2)}s` }} />
      {label && <EdgeText x={x} y={y} label={label} />}
    </>
  )
}
