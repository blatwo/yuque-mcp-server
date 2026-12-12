# Technical Stack

本文描述 `yuque-mcp` 当前使用的技术栈和工程工具链。项目本质是一个 Node.js CLI package，同时也是一个 MCP server。

## Runtime and Language

- Runtime: Node.js `>=20.0.0`。
- 开发/测试：Node.js `20.19+`、`22.12+` 或 `24+`（Vitest/Vite 要求）；`.nvmrc` 默认 Node 22。
- Language: TypeScript，`strict` 模式，编译目标为 `ES2022`。
- Module system: ESM（`package.json` 中 `type: "module"`）。
- Package entry: `dist/cli.js`，命令名为 `yuque-mcp`。

## Core Dependencies

- `@modelcontextprotocol/sdk`: MCP SDK，用来创建 server、注册 `tools/list` 和 `tools/call` handler，并提供 stdio / streamable HTTP transport（传输层）。
- `axios`: 语雀 HTTP API client。
- `marked`: 将小记的 Markdown 正文转换成语雀渲染所需的 HTML。
- `zod`: tool 入参 validation（参数校验）。
- `zod-to-json-schema`: 将 Zod schema 转成 MCP client 可理解的 JSON Schema。

## Configuration and Authentication

当前运行时配置由 `src/config.ts` 统一解析（CLI 和 HTTP 入口共用），然后传给 server 和 `YuqueClient`：

- OpenCode 使用 `install --client=opencode`，项目配置只写入 `{env:YUQUE_TOKEN}`。交互安装先选客户端，OpenCode 跳过凭据输入。
- Token 读取优先级：`YUQUE_TOKEN` -> `YUQUE_PERSONAL_TOKEN` -> `--token`。
- Host / Base URL 读取优先级：`YUQUE_HOST` -> `--host` -> `YUQUE_BASE_URL` -> `--base-url`。
- `YUQUE_HOST` / `--host` 传站点或空间地址（如 `https://your-space.yuque.com`），会自动补全 `/api/v2`；`YUQUE_BASE_URL` / `--base-url` 传完整 API base URL。
- 默认语雀 API base URL 由 `YuqueClient` 提供：`https://www.yuque.com/api/v2`。
- 请求认证 header 为 `X-Auth-Token`。
- HTTP 入口（`src/index.ts`）监听 `PORT`，默认 `3000`。
- 所有环境变量直接从进程环境读取，项目不加载 `.env` 文件。

HTTP 入口（`src/index.ts`）额外支持：

- `PORT`: 监听端口，默认 `3000`。
- `HOST`: 绑定地址，默认 `127.0.0.1`（回环）。默认开启 DNS rebinding 防护（校验 Host header）；显式设置为非回环地址时防护关闭，网络暴露需自行加认证层。
- 回环 Host 白名单包含 IPv4、`localhost` 和 IPv6 `[::1]`，以及它们带监听端口的形式。
- 初始化请求体最多 1 MiB（按 UTF-8 字节计数；超限返回 HTTP 413），非法 JSON 返回 HTTP 400 / JSON-RPC `-32700`。
- 会话空闲 30 分钟后回收，每分钟检查一次；正在处理的请求不会被回收。过期 session ID 返回 HTTP 404，客户端需重新 initialize。

## Development Tooling

- `tsx`: 本地开发运行 TypeScript 入口，`npm run dev` 会 watch `src/cli.ts`。
- `typescript`: `npm run build` 负责编译到 `dist/`，再用 Node.js 脚本在非 Windows 系统给 `dist/cli.js` 加执行权限，不依赖 shell 的 `chmod`。
- `vitest`: 单元测试、contract tests 和 real API smoke tests。`npm test` 单次运行全量测试，`npm run test:watch` 进入 watch 模式。
- `@vitest/coverage-v8`: 测试覆盖率。
- `eslint`: TypeScript lint。
- `prettier`: 代码格式化。
- `conventional-changelog-cli`: 生成 changelog。
- `scripts/new-tool.js`: `npm run new:tool -- <domain> <yuque_tool_name>` 生成新 tool 骨架和步骤清单。

## Test Layers

- Tool tests: 覆盖各 domain tool handler 的行为。
- Service tests: 覆盖 `YuqueClient` API wrapper。
- MCP contract tests: 固定 MCP tool surface、JSON Schema 和 OpenAPI 映射。
- HTTP integration tests: 用真实 HTTP server 和 MCP transport 验证 IPv6、初始化大小边界、parse error 和会话关闭，不调用真实语雀 API。
- Real API smoke tests: 通过环境变量显式开启（见下节），用真实语雀 API 验证读路径和可选写回读回路径。

## Test Environment Variables

Real API smoke tests（`tests/real-api/smoke.test.ts`）默认跳过，通过以下环境变量显式开启：

- `YUQUE_REAL_API=1`: 开启 real API smoke tests，未设置时整个 describe 跳过。
- `YUQUE_TOKEN`、`YUQUE_PERSONAL_TOKEN` 或 `YUQUE_MCP_TEST_TOKEN` 按顺序提供真实 API 认证 token。
- `YUQUE_BASE_URL`: 可选，指向私有部署实例的完整 API base URL。
- `YUQUE_REAL_REPO_ID`: 可选，指定被测知识库；未设置时自动发现当前用户的第一个知识库。
- `YUQUE_REAL_WRITE=1` 且 `YUQUE_REAL_WRITE_NOTE_ID=<note id>`: 可选，开启写路径测试；会更新指定小记并在测试结束时恢复原内容，请使用专门的 scratch 小记。

示例：

```bash
YUQUE_REAL_API=1 YUQUE_PERSONAL_TOKEN=<token> npx vitest run tests/real-api/smoke.test.ts
```

另外，packed install smoke（`npm run smoke:pack-install`）可用 `YUQUE_MCP_SMOKE_NPM_CACHE` 覆盖 npm cache 路径，CI workflow 已设置该变量。

## Continuous Integration

- 主 CI（`.github/workflows/ci.yml`）在 Ubuntu/Windows × Node.js 20/22/24 矩阵上运行 `npm run check`（lint、format:check、typecheck、test、build，与本地质量门同一条命令）和两个 dist smoke tests，另有独立 job 收集测试覆盖率。
- `.gitattributes` 固定文本文件为 LF，避免 Windows checkout 与 Prettier 的 `endOfLine: lf` 冲突。
- Real API smoke（`.github/workflows/real-api-smoke.yml`）只跑读路径，使用 repo secret `YUQUE_MCP_TEST_TOKEN`（专用测试账号）和可选 repo variable `YUQUE_REAL_REPO_ID`。触发方式：手动 workflow_dispatch、每周定时、或给 PR 打 `real-api` label（label 权限即授权门槛）。写路径测试永不在 CI 开启。

## Release Shape

本 fork 通过 GitHub Releases 分发 `npm pack` 生成的安装包。下载并核对 SHA-256 后，执行 `npm install -g ./yuque-mcp-1.1.1.tgz`，将 MCP 客户端的启动命令设为 `yuque-mcp`，参数留空。自动安装向导生成的 `npx -y yuque-mcp` 仍指向 npm 包。仅上游仓库的 Release 会运行 `publish.yml` 的 npm 发布任务。

本分支保留上游 `yuque/yuque-mcp-server` 的包名 `yuque-mcp` 和 MCP 标识 `io.github.yuque/yuque-mcp`。在 fork 中验证本地改动时使用 `npm run build` 后的 `node dist/cli.js`。`npx -y yuque-mcp` 加载 npm 包，无法保证包含本地改动。独立发布前需确认包名、MCP 标识、仓库链接和发布权限。

项目通过 npm package 发布，`package.json` 的 `files` 只包含 `dist`、README、LICENSE 和 CHANGELOG。`prepublishOnly` 会先执行 `npm run build`。
