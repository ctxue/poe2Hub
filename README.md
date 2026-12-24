# poe2Hub

面向《流放之路 2》国服的 Windows 桌面工具。可以查看通货行情、导入角色构筑，并在本地用 Path of Building 计算换装和天赋调整后的变化。

[下载 Windows x64 版本](https://github.com/ctxue/poe2Hub/releases/latest)

## 通货行情

查看国服通货的买卖走势、五档盘口和历史报价。支持多通货对比、收藏和价格提醒。

![poe2Hub 通货行情与买卖趋势](docs/screenshots/currency.png)

## 快捷查价

在侧栏打开 **查价**，粘贴一件国服装备的完整文本，或输入通货名、底材名。点击「填入示例」可试用整套流程。市集挂单需要官方账号授权。

快捷键默认关闭。请在「快捷键设置」选用游戏内未绑定的按键，建议使用无边框窗口。启用后，默认操作如下。

| 操作 | 作用 |
| --- | --- |
| 悬停装备，物品说明出现后按一次 \`F8\` | 向前台游戏发送一次 \`Ctrl + C\`，只使用本次更新的物品文本自动查价。可在查价页选 F1 至 F11 |
| 可选地面识别 | 同一按键复制超时时识别鼠标附近的单个掉落名称，只能按名称参考 |
| 按住浮窗顶部拖动 | 移动浮窗，鼠标停留或编辑期间暂停自动关闭 |
| 点击浮窗挂单 | 查看该装备的属性和词缀，再点返回箭头切回列表 |
| 修改浮窗中的条件，点击「按条件查价」 | 在原位置更新价格和挂单。可用「浏览器打开市集」在系统默认浏览器查看最近一次查询结果 |

快捷键唤出浮窗后自动按复制的装备词缀查价。顶部显示样本中位数，中间可微调词缀，底部最多展示前 10 件挂单。只有修改条件后才会出现「按条件查价」。浏览器中的登录状态与应用分开。

「快捷键设置」里的「预览浮窗」也会查询市集。未载入装备时，它会用示例鞋履的四条词缀查询实际挂单，不限数值。

默认按识别到的词缀设定上下限。双端伤害范围按均值匹配，未匹配的行会单独列出。查不到时，可以放宽 10%、取消次要词缀、清空数值限制或添加其他条件，然后点击「按当前条件查价」。点击「恢复精准」可重置筛选。

挂价按币种分组，按价格升序分批读取并按账号收起。样本中位数只代表已读挂单。试穿原物品始终用复制的数值，试穿市集物品则使用对应挂单，均在本地 PoB 预览。记录仅保留本次运行的最近 50 件，星标收藏会在本机保存物品文本。

查价独立于物价补丁，不修改游戏文件，不注入游戏进程，不持续监听剪贴板。单键查价会覆盖剪贴板，游戏和应用权限不一致时可能被 Windows 阻止。地面识别只在手动触发时截取局部画面，截图不保存、不上传。独占全屏下浮窗可能不可见。第三方工具的使用请遵守所在服务器规则。

## 角色与装备

导入 WeGame 分享链接或 PoB 码，查看装备、技能和伤害指标。可保存构筑、建立换装清单，或在模拟模式下从零搭建角色。

![poe2Hub 角色装备、技能组合与 DPS 面板](docs/screenshots/equipment.png)

## 天赋树

查看当前构筑的天赋、升华和珠宝插槽。支持编辑天赋、预览分配路线，并用热力图查看不同节点的计算收益。

![poe2Hub 天赋树与已分配路线](docs/screenshots/passive-tree.png)

## 掉落过滤与物价补丁

打开侧栏的 **过滤**，可以分别配置两项功能。

- **物价补丁** 在简体中文物品名后显示参考单价，例如「剥离石(0.67d)」。更新前可以对照游戏内已安装的价签，查看新增、改价和移除的物品。装备可按底材查价或手动标价。
- **掉落过滤** 可以从空白、行情分档或已有过滤器开始。搜索、添加、复制和排序规则，预览显示与隐藏效果。支持自定义文件名另存，也能备份后保存到当前文件。

**物价补丁会备份并替换客户端资源索引，有游戏异常或账号处罚风险。** 只使用掉落过滤无需修改游戏资源。详见[设置与还原指南](docs/loot-filter.md)。

![poe2Hub 物价补丁：把通货价格写进物品名](docs/screenshots/loot.png)

下图中「5x 宝石匠的棱镜(5.38e)」表示掉落 5 个，每个参考价 5.38 崇高石。

![poe2Hub 游戏内物价补丁效果：掉落名牌直接显示通货价格](docs/screenshots/loot-ingame.png)

![poe2Hub 掉落过滤：按价值分档生成过滤器](docs/screenshots/loot-filter.png)

价签使用应用时的单价，行情刷新后需要重新应用。应用前请退出游戏和 WeGame，游戏更新前先还原。

装备与天赋截图使用公开的 [PoB 示例构筑](https://pobb.in/h9FYdoZx-3h_)。通货报价来自 [poecurrency.top](https://poecurrency.top/)，采用国服 OCR 数据。

## 下载与运行

- **安装版**：从 Releases 下载 Windows x64 安装程序。
- **便携版**：下载 ZIP，完整解压后运行 `poeHub.exe`。请将 `pob` 资源目录与程序放在同一级。
- 需要 Windows 10 或 11 和 Microsoft Edge WebView2 Runtime。查看行情、导入构筑和本地计算可用访客模式。访问官方市集时需要官方账号授权。
- DPS 由本地 PoB 引擎按当前技能、武器组和战斗配置计算。游戏内条件变化时，实际伤害也会变化。

## 本地开发

需要 Node.js 22+、Rust stable、Visual Studio C++ Build Tools 和 WebView2。

```sh
npm ci
npm run tauri dev
npm run lint
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```

```sh
npm run package:zip
npm run tauri -- build --config src-tauri/tauri.bundle.conf.json --ci
```

便携包和校验文件输出到 `artifacts/`，安装包输出到 `src-tauri/target/release/bundle/nsis/`。打包只包含程序和运行资源。

## 数据与第三方许可

PoB 桥接来自 [PoB Redux](https://github.com/pobredux/pob-redux)，版本与许可见 [vendor/pob-engine](vendor/pob-engine)。计算数据来自 [PathOfBuildingCommunity](https://github.com/PathOfBuildingCommunity)，中文字典来自 [PobTools-zh](https://github.com/Hsiung-Shao/PobTools-zh)，来源及许可随 [运行资源目录](src-tauri/resources) 保留。游戏贴图归 Grinding Gear Games 或各自权利人所有。

软件使用本机 WebView 保存官方会话，构筑和计算在本地处理。项目与 Grinding Gear Games、腾讯或 WeGame 无官方隶属关系。
