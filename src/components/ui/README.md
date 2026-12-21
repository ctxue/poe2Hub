Button、Card、Input 来自 shadcn/ui 的 New York 官方 registry：
https://ui.shadcn.com/r/styles/new-york/

组件保留在本地，统一经由 `src/components/ui.tsx` 使用。
Tailwind 主题变量位于 `src/shadcn.css`，应用布局及暗黑配色位于 `src/theme.css`。
不启用完整 Preflight，以免重置天赋树和装备展示的既有布局。

Accordion、Switch 同样取自该官方 registry，分别用于技能/配置分组和配置开关。
