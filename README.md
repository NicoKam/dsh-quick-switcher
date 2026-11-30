# DSH quick switcher / 快捷切换器

Keyboard-first workspace, model and recent-conversation selection for DeepSeek Harness (DSH).
个人键盘切换插件，不修改 DSH 应用本体。拼音词库打包在浏览器产物中，不需要 CDN。

## 功能

| 功能 | Desktop 默认快捷键 |
| --- | --- |
| 选择工作区（仅新会话） | Cmd/Ctrl+R；冲突时 Cmd/Ctrl+Shift+R |
| 切换模型 | Cmd/Ctrl+M |
| 最近会话 | Ctrl+Tab / Ctrl+Shift+Tab（macOS 也是 Control） |

工作区/模型选择器支持有序词前缀及中文拼音搜索、↑↓、Enter 确认、Esc 取消。
名称按 ASCII 字母/数字/下划线连续词和逐字汉字拆分，不拆驼峰或下划线。
可跳过整个词，但命中词时只能连续消费词首前缀；例如 `github workflow` 可匹配 `gw`、`giwo`，不能匹配 `gh`、`hub`。
`工作台` 可匹配 `gzt`、`gongzt`、`工作台`、`工台`；不支持 `工zt` 的拼音原文混用。
项目名和完整路径分别匹配；路径/显示副文本优先支持字面连续子串。
不自动 trim、不做 Unicode normalization、不按空格拆成 AND 条件；保留原列表排序。

多个 Provider 时显示双栏：← 进入 Provider 栏，↑↓ 筛选，→ 或 Enter 进入模型栏。
只有一个 Provider 时隐藏左栏。

最近会话中，按住 Ctrl 配合 Tab 或 ↑↓ 选择，松开 Ctrl 提交。鼠标点击直接切换并关闭，
后续松开 Ctrl 不会重复触发。黄色静态点表示等待人工介入，悬停提示区分等待审批、计划待审阅和等待回答；
人工介入优先于运行状态。旋转圆环表示会话自身或其直接子代理仍在运行，悬停及无障碍标签会补充运行中的子代理数量。
状态优先级为：等待人工介入 → 自身或子代理运行 → 已完成未读 → 空闲。绿色点表示已完成未读。
子代理状态复用 DSH 侧栏的目录和实时状态；不会把子代理额外加入切换列表。处理完交互或子代理结束后，状态跟随 DSH 实时更新。
只展示当前打开的空白会话（`blank === true`），并放在第一行；其他空白会话隐藏。
状态复用 DSH 数据，插件不会自行标记已读。

## 可视化配置

在 DSH **设置 → 快捷切换器** 中调整，修改立即生效并保存在当前设备 localStorage，重启保留：

配置按三个选择器分组：

- **通用**：动画开关（默认开启），统一控制三个选择器及 loading 旋转。
- **工作区选择器**：选择项目后聚焦输入框（默认开启）。聚焦仅在项目会话成功打开后执行，与模型选择的聚焦设置独立。
- **模型选择器**：模型提供方筛选栏（自动／始终显示／隐藏）、选择模型后聚焦输入框。
- **最近会话切换器**：最近会话数量（默认 12，2–50）、最近修改时间（默认 7 天内，可选 1／3／7／14／30／90 天内或不限制）。

当前打开的会话不受时间限制，作为切换起点保留；其他会话按 DSH 的 `updatedAt` 修改时间过滤。
旧版分组动画设置会迁移为统一开关：只要任一分组曾关闭动画，统一开关默认关闭；此后以通用组的选择为准。

设置不跨设备同步。损坏或不支持版本的数据不会被覆盖；保存失败保留此前生效的值。

### 按最新会话重排工作区

在 **左侧栏底部、设置按钮上方** 点击 **重排工作区**（折叠侧栏时显示排序图标），打开小面板后点击 **立即重排**。
入口使用 DSH 公开的 `sidebar.footer.action` 插槽，面板使用 `shell.overlay`，不修改本体、不替换工作区列表或内置菜单。设置页只保留选择器偏好。
面板支持 Escape、点击背景或关闭按钮退出，并把键盘焦点还给入口；关闭不会取消已经开始的重排，可再次打开查看结果和撤销。
按每个项目的最近用户消息时间（DSH 会话 `updatedAt`）降序排列，忽略空白草稿、归档和子代理会话；没有有效会话的项目放在后面，时间相同时保持原顺序。
这是一次性操作，不改变会话内部排序、当前选择或展开状态；后续聊天不会自动重排，仍可拖拽项目。
**工作区顺序保存到 DSH Host，刷新和重启保留**，与上述仅保存在设备上的选择器偏好不同。

默认平铺重排所有项目；树形选项在本次页面运行期间保留，关闭再打开面板不会重置，刷新页面后恢复默认关闭。若使用工作区树，勾选 **保留工作区树层级（仅重排同级）**：父分组计入子项目最近活动，只重排同级项目，不改变目录归属。
成功后可点击 **撤销重排**；撤销凭据仅在当前插件/Host 运行期间有效，刷新整个页面会丢失浏览器中的按钮凭据（仅关闭并重新打开面板不会丢失），重启或更新插件会使 Host 凭据失效。
后续发生拖拽、添加或删除项目时，撤销会拒绝覆盖变化。当前 DSH 公开 API 只能逐项保存，非原子批量写入；失败时尝试恢复，并明确提示是否仍有部分调整。

Host 同时提供 `quick_switcher_workspace_order` 工具（`action: reorder | undo`，可选 `tree` 和撤销 `token`），与界面调用同一实现。
远端共享访客不能执行此全局排序，只有 Host 所有者界面和本机 Agent 工具可调用。

## 安装

通过 DSH 插件管理安装本地包目录。插件包名是 `@nicokam/dsh-quick-switcher`。
需要在支持 Cordis Client Slots、sessions、workspaces、uiWorkspace 和 shortcuts 的 DSH 中使用。
原选择器针对 DSH `0.2.2-rc.1` 开发与测试；工作区重排针对 `0.2.2-rc.3` 完成构建、单元测试和隔离 Host 服务烟测。当前 GUI 的认证页面阻止了端到端视觉验证；本地链接更新后需重启 DSH 加载新版 Host。其他版本的兼容性未验证。

如果采用本地链接安装，不要在更新安装链接之前移动或删除源码目录。
浏览器 Web 默认模型快捷键为 Alt+Cmd/Ctrl+M，工作区默认不绑定；Linux Web 不声明默认绑定。

## 快捷键副作用与限制

- Desktop 的 Cmd/Ctrl+R 原属于 DSH 的右侧页面刷新。本插件首次激活时尝试通过 DSH
  快捷键服务清除该默认绑定，再分配给工作区选择；已有自定义冲突不会覆盖。
- 可在 DSH 快捷键设置中改绑。卸载不会自动清除设备保存的覆盖；恢复刷新之前先改绑或清除工作区选择。
- 模型选择使用 DSH 原有操作，更新当前会话，并可能更新后续新会话的默认模型。
- macOS 系统可能抢占 Ctrl+↑/↓。可自行在系统快捷键设置中关闭这两个系统绑定，或继续使用 Ctrl+Tab。
  插件本身不会修改 macOS 系统偏好。

## 隐私与权限

- 插件显示当前 DSH 实例提供的工作区名称/目录、会话标题/状态和模型列表。
- 最近会话历史仅在浏览器 localStorage 保存配置数量（默认 12，最多 50）的会话 ID；不保存消息正文、标题或工作区路径。
- 插件没有第三方 HTTP 请求、遥测、凭据读取、Shell 执行或文件读取功能。
  切换操作通过 DSH 服务完成，DSH 本身的网络行为不属于本插件的保证范围。
- 屏幕共享时，选择器可能展示工作区路径、会话标题及模型 Provider 名称，请注意隐私。

## 开发与验证

项目 `.npmrc` 固定使用公开镜像 `https://registry.npmmirror.com/`，并为 `@esbuild` 显式指定相同镜像，避免继承本机的私有 registry。现有锁文件中的公开 `registry.npmjs.org` 下载地址保留不变。

命令行 `--registry`、环境变量或其他作用域配置仍可能覆盖项目设置，因此变更依赖后应检查锁文件的 `resolved` 地址；不要提交私有镜像地址或认证信息。

修改 `client-source.js` 或 `string-match.js` 后运行构建；`client.js` 是含拼音词库的生成产物，不应手工修改：

```sh
npm ci
npm run build
npm test
node --check client.js
node --check index.js
node test.mjs
node recent-test.mjs
node settings-test.mjs
node search-test.mjs
```

回归测试覆盖 Provider 双栏导航、空白会话过滤、Ctrl+方向键、鼠标提交防重复、运行及未读状态，以及三种人工介入状态的优先级、静态黄点、交互结束后的状态恢复和本地化提示。

在 DSH 会话环境中运行 `npm run test:theme`，用当前安装的 Electron 读取真实主题声明，检查指示器颜色变量在明暗主题中均存在；黄色使用 `--dsw-alias-state-warn-primary`，缺失时回退到空闲灰点，避免状态图标无声消失。

Desktop Host 依赖解析不假定工具 shell 的 `DSH_INSTALL_DIR` 存在；缺失时使用 Electron 自身 `process.resourcesPath` 定位同安装的共享库。`test:remote` 包含清除该变量后的子进程冷启动导入测试。
工作区重排请求与结果共用 `workspace-order-protocol.js` 的严格 codec（含 `create().parse` 和结果 `decode`），构建时嵌入浏览器产物。修改该文件也需要重新构建。
在 DSH 会话环境中运行 `npm run test:remote`，使用运行安装的 Electron、Cordis 和 Client Remote 实现（不改本体），覆盖旧版 `src-json` 挂载失败、修复后重排/撤销 JSON 往返、非法输入与结果解码；连接和工作区数据隔离为测试夹具，不操作真实项目。
动态命名空间必须通过 `ctx.inject(['remote.quickSwitcherWorkspaceOrder'], scoped => ...)` 的子 Context 访问，不能从仅注入 `remote` 的父 Context 直接访问。Client 使用 `bindWorkspaceOrderRemote` 等待挂载和注入，并在命名空间卸载时撤销执行器。
普通 `npm test` 还会检查最终生成产物的严格 codec，并让父 Context 的未注入访问直接抛错；`test:remote` 额外运行实际绑定函数与真实 Cordis 插件 Context，覆盖调用和卸载，避免只测 root Context 而遗漏插件注入边界。
macOS 初版选择器做过按键验证；最新所有状态和动画并未逐一做视觉端到端验证。

本仓库不包含个人系统偏好备份、凭据、会话数据或本机 DSH profile。
仓库当前仅用于 GitHub 私有发布；npm 发布保持禁用（`private: true`）。

## 匹配模块

`string-match.js` 提供 `genStringMatchFn`、`genChineseMatchFn`、`genContentMatchFn`，返回 `null` 或原文 inclusive UTF-16 高亮区间。
词前缀快速路径及必要条件检查为线性；歧义回退 DP 最坏 O(L×K) 时间/空间，不限制或截断输入，超长歧义输入仍可能耗费较多内存。
保留消费优先、分隔符捕获计数高亮、拼音先原文后及重复区间。拼音由固定 pinyin-pro 3.29.5 决定。
本工具采用统一 UTF-16 映射，所有分隔符 UTF-16 单元可跳过，明确不复现旧非 /u 可选正则的代理对量词 bug 或非中文 code-point 映射偏移。
本次仅替换匹配算法，未增加 UI 高亮、评分、排序或防抖。
