/** 请「工作流」页面打开中心「设置」：没挂上先记着，挂上取走一次；挂着就当场收到。 */
import { expect, it, vi } from 'vitest'
import { createHubRequest } from '../../src/client/app/hubRequest.ts'

it('页面没挂上时先记着，挂上取走，只用一次', () => {
  const request = createHubRequest()
  request.settings()
  request.settings()
  const first = vi.fn()
  request.receive(first)()
  expect(first).toHaveBeenCalledTimes(1)
  const second = vi.fn()
  request.receive(second)
  expect(second).not.toHaveBeenCalled()
  request.settings()
  expect(second).toHaveBeenCalledTimes(1)
  expect(first).toHaveBeenCalledTimes(1)
})
