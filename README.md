# 叠影 Crossfade

角色驱动的跨 AI 工作台。选角色 → 增强提示词 → 跨 AI 交接，一套偏好贯穿全程。

**纯前端、零后端、数据全在本地。** 打包后是**一个 HTML 文件**，双击即可使用，不装任何东西、不连任何服务器。

---

## 快速开始

### 方式一：直接用单文件（零配置）

下载仓库里的 `dist/crossfade.html`（或自行构建），双击用浏览器打开即可。

单文件已内联全部脚本、样式与图标：**不依赖网络、不需要服务器、不需要构建环境**。

### 方式二：开发模式

```bash
npm install       # 安装依赖（全部装在项目内，不动全局）
npm run dev       # 开发服务器 → http://localhost:5173
npm test          # 242 个单元测试
npm run lint      # oxlint 静态检查
npm run typecheck # tsc 严格类型检查
npm run build:single   # 打包成单文件 → dist/crossfade.html
```

需要 **Node.js ≥ 20**。

---

## 功能一览

### 五个导航页

| 页面 | 作用 |
|---|---|
| **角色档案** | 创建 / 编辑 / 复制 / 删除角色；内含「偏好与待审」区 |
| **导入** | 从文件（Word / PDF / 文本）导入对话，或粘贴总结产物直接落地 |
| **角色提示词** | 写需求 → 套用当前角色偏好 → 生成五段结构提示词，可复制、可导出 |
| **交接单** | 粘贴对话 → 生成七区块背景文档 → 复制 / 导出给下一个 AI |
| **设置** | 模型配置、背景图、术语表、界面语言、数据导出与一键清空 |

### 文件导入（Word / PDF）

三个入口（导入页 / 角色档案 / 交接单）统一走自研解析层 `src/modules/import/`：

- **Word（.docx）**：自解 ZIP + `word/document.xml`
- **PDF**：自解对象表、`FlateDecode` 流、Type0 + Identity-H 字体的 `ToUnicode` CMap，按字体分别维护 CID 映射，逐段落还原换行
- **TXT / MD / JSON / HTML / RTF**

扫描件 PDF（无文字层）与加密 PDF 会给出明确提示，不会把乱码喂给模型。

### 背景图

设置页上传自定义背景图，自动压缩后存本地：

- canvas 压缩为 JPEG（长边 1920、质量 0.82），原图上限 8 MB
- 可调**遮罩强度**与**背景模糊**，即时生效
- 刷新不丢（localStorage 持久化 + 首屏防闪烁脚本）

### 桌面端固定侧栏

- 左侧菜单栏**固定不动**，右侧内容区独立滚动，侧栏始终可见
- 侧栏可**收起为图标窄条**（68px），5 个导航图标全部保留，状态记忆到 localStorage

### 三语言界面

简体中文 / 繁体中文 / 英文，**全站文字同步切换**。词典结构是「简体中文原文即键」，新增文案必须同步补齐另两种译文（有守护测试强制）。

---

## 核心规则实现

| 编号 | 规则 | 实现位置 |
|---|---|---|
| BR-02 | 作用域解析：角色偏好覆盖同名全局偏好；用户当次表达优先 | `src/modules/role`、`src/modules/retrieval` |
| BR-03 | 注入预算：最多 10 条 / 400 token，被裁剪的必须可见 | `src/modules/retrieval` |
| BR-04 | 结构化校验与降级：schema 失败重试 2 次，仍失败走规则模板 | `src/modules/generation` |
| BR-05 | 置信度 = 0.4 完整度 + 0.35 偏好覆盖 + 0.25 术语一致 | `src/modules/generation` |
| BR-07 | 脱敏：强识别（正则）+ 启发式（疑似）；映射表只存哈希 | `src/modules/privacy` |
| BR-08 | 术语一致性校验与一键替换 | `src/modules/terminology` |
| BR-10 | 永不静默写入：候选偏好必须用户确认 | `src/modules/learning` |
| BR-12 | 来源可追溯：学习所得偏好必带证据原文 | `src/db/factory` |
| BR-14 | 间接提示注入防护：粘贴内容一律视为数据 | `src/prompts` |

---

## 架构

```
src/
├── app/          布局、全局状态
├── pages/        五个页面
├── modules/      9 个业务模块
│   ├── provider/     模型接入（OpenAI 兼容协议）
│   ├── role/         角色与偏好
│   ├── learning/     偏好学习
│   ├── retrieval/    检索与装配
│   ├── generation/   生成域
│   ├── privacy/      脱敏
│   ├── terminology/  术语
│   ├── exporter/     编辑与导出（文本 / PDF / Word）
│   └── import/       文件解析（docx / pdf / txt / html / rtf）
├── db/           Dexie schema、迁移、记录工厂
├── schemas/      Zod 契约
├── prompts/      系统提示词模板（版本化）
└── shared/       类型、错误码、i18n、背景图、侧栏状态、工具
```

**架构硬约束**：不引入任何后端服务。所有数据落在浏览器本地（IndexedDB），服务端只做静态文件分发。

---

## 数据与隐私

- 角色、偏好、术语、交接单、审计日志全部存在浏览器 IndexedDB
- API Key 用 WebCrypto（AES-GCM）加密后存储，不写入 localStorage，不出现在导出文件中
- 脱敏映射表只存哈希，**不存明文原值**；还原映射只在内存中按会话持有
- 粘贴的对话原文**不落库**，只存生成结果与元数据
- 「设置 → 导出全部数据」可用于备份；「一键清空」不可恢复

---

## 技术栈

| 层 | 选型 |
|---|---|
| 前端框架 | React 18 + TypeScript + Vite |
| 样式 | Tailwind CSS 3 |
| 本地存储 | Dexie（IndexedDB） |
| 数据校验 | Zod 4 |
| 服务端状态 | TanStack Query 5 |
| 模型接入 | fetch 直连，OpenAI 兼容协议 |
| 测试 | Node 内置 test runner + fake-indexeddb |

---

## 测试与验收

### 单元测试

```bash
npm test          # 242 个用例，31 个套件
```

覆盖：i18n 键完整性、注入防护一致性、PDF / DOCX 解析、注入预算、作用域解析、脱敏、导入链路等。

### 浏览器端验收脚本

`scripts/` 下是基于 CDP 驱动无头浏览器的验收脚本，**只读不改产品代码**：

```bash
npm run qa:fixtures   # 先生成测试素材（docx / pdf / png）
npm run qa:v3         # 文件导入与背景图
npm run qa:v4         # 固定侧栏与收起按钮
npm run qa:functional  # 功能核对
npm run qa:e2e        # 端到端主链路（自带 mock 模型服务）
npm run qa:extra      # 边界与异常
npm run qa:extract    # 信息提取专项（准确率 / 误抽率）
npm run qa:audit      # 三语言 × 五页面巡检
npm run qa:switch     # 语言切换流畅度与布局抖动
npm run verify:i18n   # i18n 运行时逐页巡检
```

脚本需要本地起一个静态服务并启动带调试端口的浏览器：

```bash
npm run build:single
cd dist && python -m http.server 8899
# 另开一个终端，启动无头浏览器：
#   msedge --headless=new --remote-debugging-port=9333
```

产物默认写入项目下的 `.qa-reports/`（报告）与 `.qa-shots/`（截图）。

---

## 支持的模型服务

任何兼容 OpenAI 协议的服务，填地址与 Key 即可：

- DeepSeek（`https://api.deepseek.com/v1`）
- OpenAI（`https://api.openai.com/v1`）
- Ollama 本地（`http://localhost:11434/v1`，无需 Key）
- 其他兼容网关

---

## 已知限制

- 交接单长度档位与模型 max_tokens 联动，但未做超长对话的分段压缩
- 术语一致性判定用「关键词重合」近似，未做语义比对
- 脱敏的启发式规则（人名、公司名）覆盖有限，命中结果需人工确认
- 未做多设备同步
- 未做账号体系（本期纯本地）

---

## 常见问题

### 单文件打开后提示「本地数据库不可用」

浏览器的无痕 / 隐私模式会禁用 IndexedDB。请用**普通窗口**打开。

### 单文件打开后提示「不支持 WebCrypto」

部分浏览器把 `file://` 视为非安全上下文。此时 API Key 只在当前会话内存中持有，
功能正常，但**刷新页面后需重新填写**。密钥不会以明文落盘。

### PowerShell 里提示「无法识别 npm」

你的执行策略是 `Restricted`，禁止运行 `.ps1` 脚本，而 `npm` 在 Windows 上正是 `.ps1`。

**解法一（不改设置）**：把 `npm` 写成 `npm.cmd`

```powershell
npm.cmd run dev
npm.cmd run build:single
```

**解法二（一次配置）**：以管理员身份打开 PowerShell 执行

```powershell
Set-ExecutionPolicy RemoteSigned -Scope CurrentUser
```

只影响当前账户，`RemoteSigned` 是微软推荐的安全配置。

**解法三**：改用 Git Bash，npm 可直接使用。

### 双击单文件后数据存在哪

存在浏览器本地数据库里，路径由浏览器管理。数据**绑定当前浏览器 + 当前文件位置**：

- 换浏览器 → 数据不互通
- 移动文件位置 → 部分浏览器会视为不同来源，数据可能读不到

重要数据请用「设置 → 导出全部数据」备份。

---

## 开源

- 许可证：[MIT](LICENSE)
- CI：`.github/workflows/ci.yml`（Node 20 / 22 矩阵，跑 lint + 类型检查 + 测试 + 单文件构建）
- 贡献：改动请保持 `npm test` 与 `npm run typecheck` 全绿；新增界面文案需同步补齐繁体与英文译文

## 致谢

本项目实现自《叠影-开发交接文档 v3.0》及后续四轮改进需求（1.0 ~ 4.0）。
