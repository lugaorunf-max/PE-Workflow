# Precedent Studio · AI 设计探索工作台

> 一站式解决设计过程中的参考案例检索、批注、AI 对话与报告导出。

Precedent Studio 把任务书、探索问题、案例证据与设计笔记留在同一个持续更新的项目中：对话用于澄清意图和讨论案例，工作区用于组织问题、核对来源、收藏批注并沉淀结果。

<p align="center">
  <a href="#本地运行"><strong>▶ 本地运行</strong></a>
</p>

<p align="center">
  <img src="docs/images/workspace-overview.png" alt="Precedent Studio 的 Workspace 与 Design Partner Chat 双栏界面" width="100%" />
</p>

## 使用流程

### 1 · 从真实任务书开始

粘贴设计任务书，可补充一句当前倾向。系统先分析任务，再提出候选探索方向，不从固定场景或预设问题开始。

<p align="center">
  <img src="docs/images/workflow-01-brief.webp" alt="上传设计任务书" width="64%" />
</p>

### 2–3 · 在对话中确认想法，写入工作区

AI 先解释任务书中的主要设计矛盾，再把候选方向和查询做成可勾选的工作区更新。用户确认后才正式写入，仍可继续编辑、补充或归档。

<p align="center">
  <img src="docs/images/workflow-02-plan.webp" alt="在对话中确认探索方向并加入工作区" width="100%" />
</p>

### 4 · 检索并核对案例证据

每个探索问题可以检索本地案例库，也可以切换到联网探索。案例详情保留设计策略、设计意图、原文片段、项目图片和来源链接，而不只返回项目名称或一张图片。

<p align="center">
  <img src="docs/images/workflow-04-evidence.webp" alt="检索案例并查看来源证据" width="100%" />
</p>

### 5 · 引用案例，与 AI 深入讨论

案例可以被收藏、批注、排除或引用到对话。引用后，Agent 能按需读取与详情页同一份项目档案和相关正文段落，用于比较案例、解释设计操作或继续形成探索问题。

<p align="center">
  <img src="docs/images/workflow-05-discuss.webp" alt="引用案例并与 AI 深入讨论" width="100%" />
</p>

### 6 · 导出报告，或继续探索

报告优先汇总用户收藏或批注过的证据，并保留真实来源链接；项目状态也可以导出为 JSON，之后重新导入继续工作。

<p align="center">
  <img src="docs/images/workflow-06-report.webp" alt="导出设计探索报告或继续探索" width="86%" />
</p>

## 为什么做这个

设计前期调研经常散落在多个标签页和文件中：任务书、案例网站、参考图片、笔记、AI 对话和最终报告彼此分离。工具之间来回切换，不仅打断思考，也让 AI 难以知道当前课题、已经看过的案例，以及哪些证据真正受到用户关注。

在对 6 位建筑学学生的半结构式访谈中，两个问题反复出现：

1. **多标签页造成调研割裂**：检索、浏览、收藏和笔记分散在不同工具，上下文不断被打断；
2. **AI 对话与案例证据脱节**：通用聊天工具不了解当前任务书和工作区状态，用户需要反复复制案例与背景。

Precedent Studio 用一个双栏工作台连接这两类活动：

- **Workspace** 组织任务书、探索方向、查询、案例证据和用户批注；
- **Design Partner Chat** 用自然语言讨论意图、引用案例，并把修改转化成可确认的工作区操作；
- 两侧共享同一份项目状态，避免对话和实际探索计划各自发展。

## 核心功能

- **任务书解析与渐进确认**：先分析任务，再提出较大尺度的探索方向；查询在方向确认后逐层展开。
- **案例库检索**：在 200 个项目、2,311 条来源可追溯的设计策略—意图命题中检索、排序与项目去重。
- **联网探索（Beta）**：按需检索 ArchDaily 等公开项目来源，生成带原文和来源链接的临时网络证据。
- **证据工作区**：收藏案例、批注原文、引用到对话、标记不相关，并在同一查询下继续换一批案例。
- **可读案例档案**：项目图片、简介、命题、正文片段和来源元数据共用同一个 Evidence Document。
- **多轮 Agent 工具调用**：Agent 可读取项目状态、修改 Topic / Query、检索案例档案和相关正文，再完成回答。
- **结构化输出**：根据用户保留的证据生成探索摘要、打印或保存 PDF，并导入 / 导出项目 JSON。

## 系统架构

<p align="center">
  <img src="docs/images/system-architecture.webp" alt="Precedent Studio 系统架构图" width="100%" />
</p>

系统围绕一份统一的 **Shared Project State** 工作：

1. 任务书、设计倾向和被引用案例进入 Workspace 与 Chat；
2. Main Agent 在单轮对话中可以连续调用工作区工具、语言与查询工具、案例阅读工具；
3. Evidence Reader 同时连接本地已整理案例库和联网探索结果；
4. 收藏、批注和查询状态重新写回项目状态，成为后续对话与报告的依据；
5. 报告与项目 JSON 从同一状态生成，而不是重新拼接一份与工作区无关的答案。

当前所谓“记忆”具体指 **最近对话上下文 + 浏览器中持久化的项目级状态**，包括任务书、Topic、Query、收藏、批注与引用证据；它不是账号级、跨设备的个人长期记忆。

## 初步用户验证

- 对 6 位建筑学学生进行了半结构式访谈，识别出多标签页调研割裂、AI 与案例证据脱节两个高频问题；
- 在早期任务式可用性测试中，5 / 6 位参与者在无需协助的情况下完成了“任务书 → 探索问题 → 案例检索 → 批注 → 报告导出”流程。

这些结果用于检验产品方向和基本可用性，不等同于对设计质量、创造力或学习效果的正式因果评估。

## 数据与边界

- 本地语料包含 **200 个建筑项目**和 **2,311 条来源可追溯的设计策略—意图命题**；生成后的浏览语料已经包含在仓库中，正常使用无需重新构建数据。
- 本地语料以英文 Wikipedia 项目材料为主。中文查询会先转换为检索表达，再查询英文索引，因此仍可能存在语言和项目分布偏差。
- Strategy / Intention 来自上游 LLM 抽取并保留原文来源；它们应被理解为来源约束的候选解释，而不是唯一、客观的设计结论。
- 联网探索仍为 Beta。网络证据与本地已整理语料分开标记，且可能受到网页结构、访问状态和来源质量影响。
- 项目图片和网页文本保留原始来源链接。仓库不提供未确认可再分发的整库原始图片或网页全文下载。
- 当前工作区保存在浏览器 `localStorage` 中，没有账号同步和多人协作；清除浏览器数据前请先导出项目 JSON。

## 本地运行

### 环境

- Node.js `>= 22.13.0`
- pnpm `11.19.0`（仓库已在 `package.json` 中锁定版本）
- 一个有效的 DeepSeek API Key

### 启动

```bash
git clone https://github.com/lugaorunf-max/PE-Workflow.git
cd PE-Workflow
corepack enable
pnpm install
```

复制环境变量模板：

```powershell
# Windows PowerShell
Copy-Item .env.example .env.local
```

```bash
# macOS / Linux
cp .env.example .env.local
```

在 `.env.local` 中填写：

```text
DEEPSEEK_API_KEY=your_server_side_key
DEEPSEEK_MODEL=deepseek-chat
```

启动开发环境：

```bash
pnpm dev
```

打开 `http://localhost:3000`。API Key 仅由服务端路由读取；请勿把 `.env.local` 提交到仓库。

### 检查

```bash
pnpm lint
pnpm test
```

维护者如需重建浏览语料，可运行 `pnpm data:build:maintainer`；该命令依赖仓库外的冻结源数据，普通使用者不需要执行。

## 部署

仓库包含生产用 `Dockerfile`，主部署路径为：

```text
Docker → Tencent CloudBase Run
```

部署时通过云平台环境变量设置 `DEEPSEEK_API_KEY`。GitHub Pages 只支持静态页面，无法安全承载本项目的 Agent API 和服务端密钥，因此不适合作为运行环境。

## Roadmap

- [x] 任务书解析与渐进式探索计划
- [x] 本地案例库检索与来源回链
- [x] 案例收藏、原文批注与对话引用
- [x] 多轮 Agent 工具调用与项目状态持久化
- [x] 结构化探索报告与项目 JSON 导出
- [x] ArchDaily-first 联网探索 Beta
- [ ] 账号级项目同步与跨设备恢复
- [ ] 可选择的数据贡献与人工审核队列
- [ ] 面向真实设计课程的扩大可用性测试

## 作者

东南大学建筑学硕士（2028 届）｜ 正在寻找 AI 产品实习机会

欢迎通过 GitHub Issues 提交问题、建议或使用反馈。

## License

[MIT License](LICENSE)
