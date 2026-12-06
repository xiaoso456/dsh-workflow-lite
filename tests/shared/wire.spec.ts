/**
 * 线格式的**目标合法性**单测：复刻 DSH 的 `assertTarget` 与传输 URL 构造规则，
 * 守住 `rpcTarget()` / `routePath()` / `endpointName()` 不出现重复命名空间段。
 */

import { describe, expect, it } from 'vitest'
import {
  API_CHANNEL,
  endpointName,
  routePath,
  rpcTarget,
  WORKFLOW_LITE_CHANNEL,
  WORKFLOW_LITE_ENDPOINTS,
} from '../../src/shared/wire.ts'

const CHANNEL_PATTERN = /^\/[A-Za-z0-9._~-]+$/
const ENDPOINT_SEGMENT_PATTERN = /^[A-Za-z0-9_$.-]+$/

function assertTarget(channel: string, endpoint: string): string | null {
  if (!CHANNEL_PATTERN.test(channel)) return `channel ${JSON.stringify(channel)} 不合法`
  for (const segment of endpoint.split('/')) {
    if (segment === '' || segment === '.' || segment === '..')
      return `endpoint 段 ${JSON.stringify(segment)} 不合法`
    if (!ENDPOINT_SEGMENT_PATTERN.test(segment))
      return `endpoint 段 ${JSON.stringify(segment)} 字符集不合法`
  }
  return null
}

function transportUrl(channel: string, endpoint: string): string {
  return `${channel}/${endpoint}`.slice(1)
}

describe('RPC 目标', () => {
  it('通道与全部端点的目标、传输 URL、5 段结构及 routePath 一致性', () => {
    expect(API_CHANNEL).toBe('/api')
    expect(CHANNEL_PATTERN.test(API_CHANNEL)).toBe(true)
    expect(WORKFLOW_LITE_CHANNEL).toBe('workflow-lite')
    expect(WORKFLOW_LITE_CHANNEL.includes('/')).toBe(false)
    expect(WORKFLOW_LITE_ENDPOINTS.length).toBeGreaterThan(0)

    for (const endpoint of WORKFLOW_LITE_ENDPOINTS) {
      const { channel, endpoint: method } = rpcTarget(endpoint)
      expect(assertTarget(channel, method), endpoint).toBeNull()
      expect(transportUrl(channel, method), endpoint).toBe(`api/workflow-lite/${endpoint}`)
      const doubled = `${WORKFLOW_LITE_CHANNEL}/${endpointName(endpoint)}`
      expect(`${channel}/${method}`, endpoint).not.toBe(doubled)
      expect(`${channel}/${method}`.split('/'), endpoint).toHaveLength(5)
      expect(routePath(endpoint), endpoint).toBe(`/${transportUrl(channel, method)}`)
      expect(routePath(endpoint).startsWith('/api/'), endpoint).toBe(true)
    }
  })

  it('所有端点名两两不同且与 rpcTarget.endpoint 一致', () => {
    const names = WORKFLOW_LITE_ENDPOINTS.map((endpoint) => endpointName(endpoint))
    expect(new Set(names).size).toBe(names.length)
    for (const endpoint of WORKFLOW_LITE_ENDPOINTS) {
      expect(rpcTarget(endpoint).endpoint, endpoint).toBe(endpointName(endpoint))
    }
  })
})
