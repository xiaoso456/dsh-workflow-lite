/**
 * dsh-workflow-lite — 展示模式的尺寸（画布坐标，缩放 100% 时的像素）：布局按它摆，界面按它画。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/showGeo
 */

import { DISPLAY_HEAD } from './display.ts'

export const SHOW_GEO = {
  /** 步骤卡：窄一些、矮一些，好一屏多放几步（名字放不下就省略，悬停看全）。 */
  stepW: 168,
  stepH: 40,
  /** 「步骤说明」开着时步骤卡多出来的一行。 */
  descH: 18,
  /** 相邻两个位置（一列步骤、「全流程」框、触发卡）之间的空。 */
  colGap: 64,
  /** 同一列里上下两步（连同停靠条）之间的空。 */
  laneGap: 28,
  dockH: 26,
  /** 停靠条之间（左右、上下）的缝。 */
  dockGap: 4,
  /** 停靠条与步骤卡之间的空（让得开步骤的选中环）。 */
  dockOff: 6,
  /**
   * 藏起来的类型骑在步骤卡边上的记号：记忆小云在上沿左边，冒出上沿多高；文件小猫（连同 ×N）在下沿右边，
   * 垂下去多深、从卡片右边往里多远起、占多宽（连着尾巴）。上方的停靠条从小云顶上再起，上下的空隙按它们留。
   */
  markRise: 10,
  markDrop: 14,
  markRight: 13,
  markW: 43,
  memoryLeft: 12,
  memoryW: 20,
  /** 指定了执行者的小机器人也骑在上沿，固定在小云右边那一格（没有小云也不挪，同一列的上下对齐）。 */
  executorLeft: 36,
  executorW: 20,
  /** 「微停」的团子骑在右下角：一半在卡里、一半在卡外，垂下去多深、从右边往里多远起、多宽。 */
  pauseDrop: 8,
  pauseIn: 11,
  pauseW: 22,
  /** 骑着团子的步骤，换行的线往下竖着走时再往右让多远（不从团子身上穿过去）。 */
  pauseJog: 10,
  /** 镂空的看板，虚线框画在卡外多远（展示卡样式里的 `--wl-frame-out`）。 */
  boardFrameOut: 6,
  /** 写看板的线从步骤下沿垂下去时，离旁边的停靠条、小猫至少多远。 */
  boardLinkPad: 8,
  /** 停靠条最窄多宽（名字很短时）。 */
  dockMinW: 52,
  /** 「全流程」框：内边距、框顶留给「全流程」几个字的高。 */
  groupPad: 6,
  groupTop: 14,
  /** 入口小圆圈在步骤左边多远（圆心）。 */
  entry: 30,
  /** 触发卡：和步骤卡同高的双行条（名字、「● 状态 · 说明」），比步骤卡宽一点给出错原因留字数；叠着几张时的缝。 */
  triggerW: 200,
  triggerH: 40,
  triggerGap: 6,
  /**
   * 触发卡多了排到流程上方的那一框：左右、下的内边距，框顶留给「触发」几个字的高，左右两张之间的缝，
   * 框底离流程多远；整组那根线在入口左边多远处落下、离框左沿多远。
   */
  bandPad: 10,
  bandTop: 16,
  bandColGap: 8,
  bandOff: 40,
  bandDrop: 16,
  bandIn: 24,
  /** 回边在骨架上方多高处横过去，几条横段之间再错开多少。 */
  loopGap: 24,
  loopStep: 14,
  /** 回边在目标左边多远处落下（前一个空隙里，避开流程线的竖段）。 */
  loopDrop: 22,
  /** 换行的线在出发步骤右边、目标左边多远处竖着走（和同一空隙里的折线错开）。 */
  wrapJog: 12,
  /** 折成几排时，上一排的底和下一排（连同它上方的横段）之间的空。 */
  rowGap: 36,
  /** 展台离流程多远、看板之间多宽、看板标题行多高（和编辑画布的展示卡同一行）。 */
  stageGap: 48,
  boardGap: 24,
  capH: DISPLAY_HEAD,
  /** 展台一排至少多宽（流程很窄时看板不跟着缩成一条）。 */
  stageMinW: 560,
  /** 线拐弯的圆角。 */
  radius: 8,
  /** 流程线起头往出发的卡片里多画多长（藏在卡片底下，见 `leadPath`）：画布缩到一半时也盖得住起头那一截。 */
  leadIn: 16,
} as const

export interface Box {
  x: number
  y: number
  w: number
  h: number
}
