# 叠影 Crossfade

角色驱动的跨 AI 工作台。选角色 → 增强提示词 → 跨 AI 交接，一套偏好贯穿全程。

> 依据《叠影-开发交接文档-v3.0》实现的第一版可演示原型。

## 快速开始

### 方式一：双击单文件（推荐，零配置）

直接双击打开 `叠影-Crossfade.html` 即可使用，无需安装任何东西。

文件位置：
- `D:\project data\叠影-Crossfade.html`
- 或构建产物 `dist/crossfade.html`

单文件已内联全部脚本、样式与图标，不依赖网络、不需要服务器。

### 方式二：开发模式

```bash
npm install      # 安装依赖（全部装在项目内，不动全局）
npm run dev      # 启动开发服务器，浏览器打开 http://localhost:5173
npm test         # 运行 68 个单元测试
npm run build    # 生产构建，产物在 dist/
```

### 重新生成单文件

修改代码后，用这条命令重新打包：

```bash
npm run build:single
```

会生成 `dist/crossfade.html`，把它复制出来双击即可。

> **Windows PowerShell 用户注意**：若提示「无法识别 npm」，说明你的执行策略是 Restricted。
> 改用 `npm.cmd run build:single`，或参考文末「常见问题」。

## 第一次使用（3 步）

1. **配置模型**：左侧「设置」→ 选服务商 → 填 API Key → 「测试连接」→ 「保存配置」
2. **建一个角色**：左侧「角色档案」→ 「新建角色」→ 填角色名与定位 → 保存
3. **生成增强提示词**：回到「提示词增强」→ 写一句需求 → 「生成增强提示词」

角色不做任何预设，全部由你创建。

## 五个页面

| 页面 | 作用 |
|---|---|
| 提示词增强 | 写需求 → 套用当前角色偏好 → 生成五段结构提示词，可复制、可导出 |
| 角色档案 | 创建、编辑、复制、隐藏角色 |
| 偏好与待审 | 手动加偏好；从对话中抽取候选偏好，确认后才写入 |
| 交接单 | 粘贴对话 → 生成七区块背景文档 → 复制给下一个 AI |
| 设置 | 模型配置、术语表、数据导出与一键清空 |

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

## 架构

```
src/
├── app/          布局、全局状态
├── pages/        五个页面
├── modules/      9 个业务模块（MOD-01~09）
│   ├── provider/     模型接入（OpenAI 兼容协议）
│   ├── role/         角色与偏好
│   ├── learning/     偏好学习
│   ├── retrieval/    检索与装配
│   ├── generation/   生成域
│   ├── privacy/      脱敏
│   ├── terminology/  术语
│   └── exporter/     编辑与导出
├── db/           Dexie schema、迁移、记录工厂
├── schemas/      Zod 契约（与文档 10.2 一一对应）
├── prompts/      系统提示词模板（版本化）
└── shared/       类型、错误码、工具
```

**架构硬约束**：不引入任何后端服务。所有数据落在浏览器本地（IndexedDB），服务端只做静态文件分发。

## 数据与隐私

- 角色、偏好、术语、交接单、审计日志全部存在浏览器 IndexedDB
- API Key 用 WebCrypto（AES-GCM）加密后存储，不写入 localStorage，不出现在导出文件中
- 脱敏映射表只存哈希，**不存明文原值**；还原映射只在内存中按会话持有
- 粘贴的对话原文**不落库**，只存生成结果与元数据
- 「设置 → 导出全部数据」可用于备份；「一键清空」不可恢复

## 技术栈

| 层 | 选型 |
|---|---|
| 前端框架 | React 18 + TypeScript + Vite 4 |
| 样式 | Tailwind CSS 3 |
| 本地存储 | Dexie（IndexedDB） |
| 数据校验 | Zod 4 |
| 服务端状态 | TanStack Query 5 |
| 模型接入 | fetch 直连，OpenAI 兼容协议 |
| 测试 | Node 内置 test runner + fake-indexeddb |

> **为什么是 Vite 4 / Tailwind 3**：本机 Windows 启用了「智能应用控制」，会拦截未签名的 `.node` 原生模块。Vite 7/8 依赖的 rollup/rolldown 原生模块无法加载，故降级到不依赖原生模块的 Vite 4 + Tailwind 3。功能不受影响。

## 支持的模型服务

任何兼容 OpenAI 协议的服务，填地址与 Key 即可：

- DeepSeek（`https://api.deepseek.com/v1`）
- OpenAI（`https://api.openai.com/v1`）
- Ollama 本地（`http://localhost:11434/v1`，无需 Key）
- 其他兼容网关

## 已知限制（原型阶段）

- 交接单长度档位与模型 max_tokens 联动，但未做超长对话的分段压缩
- 术语一致性判定用「关键词重合」近似，未做语义比对
- 脱敏的启发式规则（人名、公司名）覆盖有限，命中结果需人工确认
- 未做多设备同步（文档 OQ-09 计划在 v1.2 评估）
- 未做账号体系（文档 OQ-10，本期纯本地）

## 常见问题

### 单文件打开后提示「本地数据库不可用」

浏览器的无痕/隐私模式会禁用 IndexedDB。请用**普通窗口**打开。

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

**解法三**：改用 Git Bash（`C:\Program Files\Git\git-bash.exe`），npm 可直接使用。

### 双击单文件后数据存在哪

存在浏览器本地数据库里，路径由浏览器管理。数据**绑定当前浏览器 + 当前文件位置**：
- 换浏览器 → 数据不互通
- 移动文件位置 → 部分浏览器会视为不同来源，数据可能读不到

重要数据请用「设置 → 导出全部数据」备份。
