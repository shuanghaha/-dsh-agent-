/**
 * Editor 定制：去掉自绘的上下两条整宽横线。
 *
 * `Editor.render()` 在内容前后各输出一行 `────`（`renderTopBorder` / `renderBottomBorder`），
 * 都是 protected、没有开关。这两条在终端里读起来像表格线，把"输入区"降级成"表格行"，
 * 也白占 2 行高度。
 *
 * 做法：两个方法返回哨兵值，渲染后过滤掉哨兵行。**不能用 `slice(1, -1)`**——底边线之后
 * 还会追加补全菜单的行，切尾会把菜单最后一项吃掉。
 *
 * @module dsh-mini/app
 */

import { Editor } from '@earendil-works/pi-tui'

/** 边线占位：正常内容不会包含这个串（导出以便单测断言过滤边界）。 */
export const BORDER_SENTINEL = '\u0000dsh-border\u0000'

/** 过滤边线哨兵行（单独导出，便于不依赖 TUI 直接单测）。 */
export function dropBorders(lines: readonly string[]): string[] {
  return lines.filter((line) => line !== BORDER_SENTINEL)
}

export class PlainEditor extends Editor {
  protected override renderTopBorder(): string {
    return BORDER_SENTINEL
  }

  protected override renderBottomBorder(): string {
    return BORDER_SENTINEL
  }

  override render(width: number): string[] {
    return dropBorders(super.render(width))
  }
}
