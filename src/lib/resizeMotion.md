尺寸回弹由 App 中的 observeResizeMotion 统一管理，自动覆盖卡片、提示信息、登录区、菜单浮层和天赋悬浮区。

其他容器加上 `data-resize-motion` 即可接入。默认左上角为缩放原点；右侧浮层可通过 CSS 设置 `transform-origin: right top`。

初次显示和隐藏不做尺寸缩放，控件移除时自动清理。遵循系统“减少动态效果”设置。不要标记 Canvas、iframe、游戏 Tip 或连续拖动的装备图片，以免影响定位和操作。
