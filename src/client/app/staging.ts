/**
 * dsh-workflow-lite — 主机上的暂存包（取回来、传上去还没导入的那份）在一栏里的去留。
 *
 * - 一栏手里最多一份：开始读新的、停下、离开这一栏（卸载）时让主机删掉；导入 / 更新用掉了就不再删；
 * - 每读一次算一轮（{@link Ticket}）：读到一半又换了、停了、离开了，这一轮晚到的结果不要，它带回来的暂存也删掉。
 *
 * 主机那边没人用的暂存放久了自己会清，这里删是为了不留到那时。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/staging
 */

import { useEffect, useRef, useState } from 'react'
import type { WorkflowLiteRpc } from '../rpc.ts'

/** 读一次的凭据。 */
export interface Ticket {
  /** 这一轮还算数（没换、没停、没离开）。 */
  live(): boolean
  /** 收下这一轮取到的暂存：还算数就记着它、回 `true`；作废了就删掉、回 `false`。 */
  keep(token: string): boolean
}

export interface Staging {
  /** 开始新的一轮：手里那份删掉。 */
  begin(): Ticket
  /** 停下：这一轮作废，手里那份删掉。 */
  stop(): void
  /** 手里那份用掉了（导入、更新落盘了），不用再删。 */
  consumed(): void
}

/** 让主机删掉一份暂存（删不掉也不要紧，主机过后自己清）。 */
export function discardStaged(rpc: WorkflowLiteRpc, token: string): void {
  void rpc.call('pack/discard', { token }).catch(() => undefined)
}

export function createStaging(discard: (token: string) => void): Staging {
  let round = 0
  let held: string | null = null
  const drop = (): void => {
    const token = held
    held = null
    if (token !== null) discard(token)
  }
  return {
    begin() {
      const mine = ++round
      drop()
      return {
        live: () => mine === round,
        keep(token) {
          if (mine !== round) {
            discard(token)
            return false
          }
          if (held !== token) drop()
          held = token
          return true
        },
      }
    },
    stop() {
      round += 1
      drop()
    },
    consumed() {
      held = null
    },
  }
}

/** 一栏的暂存：卸载时这一轮作废、手里那份删掉。 */
export function useStaging(rpc: WorkflowLiteRpc): Staging {
  const rpcRef = useRef(rpc)
  rpcRef.current = rpc
  const [staging] = useState(() => createStaging((token) => discardStaged(rpcRef.current, token)))
  useEffect(() => () => staging.stop(), [staging])
  return staging
}
