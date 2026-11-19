/**
 * Editor 定制：把默认的整宽直线边框换成圆角对话框。
 *
 * `Editor` 默认在内容上下各画一条 `────`（`renderTopBorder` / `renderBottomBorder`，protected、
 * 无开关），读起来像表格线。这里覆写成 `╭─╮ / ╰─╯`，既保留"这是一个输入框"的容器感，
 * 又不至于像表格。颜色仍走 `borderColor`（来自 `ThemeFns.line`，`NO_COLOR` 下自动退化为无色）。
 *
 * shortcut: 覆写后不再绘制"上下还有隐藏行"的滚动指示符（`↑ N` / `↓ N`）；
 * 多行输入超出视口时靠光标自行滚动，等真的有人贴长文再补。
 *
 * @module dsh-mini/app
 */

import { Editor } from '@earendil-works/pi-tui'

export class BoxedEditor extends Editor {
  protected override renderTopBorder(width: number): string {
    return this.borderColor(frame(width, '╭', '╮'))
  }

  protected override renderBottomBorder(width: number): string {
    return this.borderColor(frame(width, '╰', '╯'))
  }
}

/** 视口窄到放不下角标时退化为纯直线，避免行宽超出视口。 */
function frame(width: number, left: string, right: string): string {
  if (width < 4) return '─'.repeat(Math.max(0, width))
  return `${left}${'─'.repeat(width - 2)}${right}`
}
