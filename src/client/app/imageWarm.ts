/**
 * dsh-workflow-lite — 先把图解码好，再交给 `<img>`。
 *
 * 展示卡里的图是 data URL：解码要几十毫秒（6.9MB 的 2200×1400 截图约 58ms）。`decoding="async"` 的图挂上去以后，
 * 头几帧画的是空框，卡片上那一片先是底纹（亮色主题下就是白的），图才出来——看着像闪一下。
 * 读取本来就要等（卡片这时显示「读取中」），把解码并进这段等待：挂上去的那一帧就是完整的图。
 * 解码结果浏览器按地址存着，同一张再来一次约 1ms。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/imageWarm
 */

/**
 * 把一张图解码好（失败也当解好了：解码不了还是要挂上去，交给浏览器自己处理）。
 * @param url - 图的地址（展示卡里是 data URL）。
 * @returns 解码结束（或失败）时兑现。
 */
export function warmImage(url: string): Promise<void> {
  const probe = new Image()
  probe.src = url
  return probe.decode().then(
    () => undefined,
    () => undefined,
  )
}
