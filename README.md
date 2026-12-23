# TidyDisk — 跨平台电脑文件整理与系统清理工具

面向 **macOS** 与 **Windows** 的本地桌面工具（基于 Electron + React + TypeScript），集成了实时内存/磁盘监控、可清理缓存扫描、空间占用可视化、重复文件查重以及支持预览与一键撤销的文件智能整理。

## 核心功能

1. **实时系统监控（概览）**
   - 实时监测 CPU 负载与历史趋势曲线
   - 实时监测内存（RAM）使用率（macOS 下解析 `vm_stat` 精确展示活跃/联动/压缩/文件缓存内存）
   - 自动识别本机所有磁盘与外接卷容量
   - 支持最小化至系统托盘 / macOS 顶部菜单栏实时查看内存百分比与磁盘可用空间
2. **智能清理（适配 macOS & Windows 规则库）**
   - 覆盖系统缓存、崩溃日志、主流浏览器缓存（Chrome/Edge/Arc/Brave/Firefox）、开发者缓存（npm/pnpm/yarn、pip/uv、Homebrew、Xcode DerivedData、Gradle/Cargo/Go、AI 模型缓存）及下载目录旧安装包
   - 内置代码工作区构建垃圾扫描（`node_modules`、`.next`、`dist`、`target`、`__pycache__`、`.venv` 等）
   - **安全策略**：默认移入系统废纸篓 / 回收站；可手动切换至“彻底删除”模式（强制二次勾选确认），并内置系统敏感目录保护黑名单
3. **空间分析 & 大文件定位**
   - 异步高速目录扫描，支持目录占比钻取、文件类型堆叠分布图与 Top 50 超大文件排行
4. **重复文件查重 & 空目录清理**
   - 借鉴 Czkawka 三级过滤算法（文件大小 → 头尾 8KB 部分哈希 → 全量 SHA-256），支持“保留最新 / 保留最短路径”智能勾选
5. **文件智能整理（本地规则 + 预留 AI 接口）**
   - 支持按类型、按时间、类型+时间、自定义扩展名映射自动归类
   - 预留 **OpenAI 兼容协议 AI 接口**（支持 OpenAI、DeepSeek、本地 Ollama 等，仅传文件名元数据不上传文件内容）
   - 强制 **Dry-run 预览**、同名冲突自动避让、本地持久化历史日志支持**一键撤销**

## 开发与运行

```bash
# 安装依赖
npm install

# 开发模式（热更新 + 启动桌面应用）
npm run dev

# 构建并启动桌面应用
npm start

# 运行核心模块单元测试
npm test
```

## 打包发布（macOS & Windows）

```bash
# 打包 macOS (.dmg / .zip)
npm run package:mac

# 打包 Windows (.exe 安装包 / 便携版)
npm run package:win
```
