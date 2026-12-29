<p align="center">
  <img src="./icon.png" alt="DSH Toaster Icon" width="112" height="112">
</p>

<h1 align="center">DSH Toaster（吐司机 · <code>dsh-toaster</code>）</h1>

<p align="center">
  致敬 1989 年 <em>After Dark</em> 飞翔烤面包机——在 DeepSeek Harness 角落养一台复古镀铬双槽吐司机。<br>
  <strong>不绑定任何主题</strong>（Shadow DOM 样式隔离）· 零原生依赖 · 跨平台开箱即用
</p>

---

## 核心玩法

- **活体烘烤状态机**（实时跟随外部 DSH 状态）
  - **干活 (`thinking / working / tool`)**：拉杆自动按下，槽内橘红加热丝发光，两片吐司下沉烘烤。
  - **卡审批 (`waiting`)**：半生不熟的吐司弹出一半抖动提醒，催你回去点确认。
  - **任务完成 (`idle`)**：「**叮！**」一声机械弹簧弹起，金黄黄油吐司出炉。
  - **报错 (`error`)**：直接**冒黑烟弹出焦炭吐司**，并自动将报错上下文收进托盘方便复盘。
- **3 套复古机身涂装**：`Chrome '58`（经典镜面镀铬）/ `Mint Diner`（美式薄荷绿）/ `After Dark`（暗夜带像素小翅膀）。
- **烘烤档位旋钮（1~5 档番茄钟）**：直接对应 `5m / 10m / 15m / 25m / 45m` 专注计时，按一下吐司机右侧拉杆立刻开烤，到点「叮！」一声弹起。
- **涂黄油收藏 & 装盘导出**：一键把外部 DSH 的高光回复涂上黄油收入托盘（`localStorage` 持久化），支持回填主输入框、或一键装盘导出脱敏 Markdown。
- **After Dark 放飞彩蛋**：托盘里点一下「放飞」，整个屏幕飘起带小翅膀的 1989 经典飞翔烤面包机（不挡任何点击）。

## 0.1.1 宿主兼容性

- 适配 DSH 0.4 的 `ChatSnapshot`，按当前轮次识别思考、输出和工具调用。保留旧宿主的 `chat.legacy` 读取方式。
- 收藏读取当前会话**已加载范围**内最近一条有正文或图片的助手回复，包括正在输出的内容和中断时保留的片段。滚动位置不影响读取，不主动加载更早的历史。空快照和会话切换期间不从页面抓取内容。仅在宿主没有 `useChat` 时或离线预览中使用 DOM 兼容路径。
- 快照只提取文本和 `[图片]` 占位符，跳过思考、工具参数、工具结果及隐藏节点。托盘按原规则在本机保存最近 30 条，每条最多 4000 个字符。Markdown 仅导出托盘，替换常见用户主目录中的用户名，分享前请检查正文中的其他敏感信息。

## 开发与验证

```bash
npm install
npm run build      # 生成单文件 lib/client.js（内联 CSS）
npm run preview    # 生成离线交互预览 dist/preview.html
npm test           # 运行构建与全部单元测试
```

## 许可证

[MIT](./LICENSE)
