# Core Architecture

`yuque-mcp` 的核心目标是把语雀 API 包装成 MCP tools，让 AI client 可以通过标准 tool call 访问语雀知识库。

## High-level Flow

```text
MCP client
  -> stdio or streamable HTTP transport
  -> MCP server
  -> Zod input schema validation
  -> domain tool handler
  -> YuqueClient
  -> Yuque HTTP API
```

这个 flow（数据流）的关键点是：MCP 边界负责稳定 tool contract（工具契约），`YuqueClient` 负责语雀 API 调用，格式化层负责把返回值整理成 AI-friendly JSON。

## Entry Points

- `src/cli.ts`: npm bin 入口，通过 `src/config.ts` 解析 token 和 base URL，默认以 stdio transport 启动 MCP server。直接在终端运行时会打印安装指引，避免用户误以为服务卡住。
- `src/index.ts`: HTTP 入口，读取同一组 token / base URL 配置，使用 `StreamableHTTPServerTransport` 并监听 `PORT`（默认 `3000`）。每个 MCP session 对应一对独立的 transport + server 实例（initialize 时创建，session 关闭时清理）；默认只绑定 `127.0.0.1` 并开启 DNS rebinding 防护，设置 `HOST` 环境变量可显式暴露到其他网卡（此时防护关闭，需自行加防护层）。
- `src/cli-install.ts`: CLI 子命令入口，负责 `install` 和 `setup`，把 `yuque-mcp` 写入不同 MCP client 的配置文件。
- `src/config.ts`: 统一的 token / host 解析逻辑，被 CLI 和 HTTP 入口共用。

HTTP 初始化请求先按字节限制到 1 MiB，再解析 JSON；超限返回 413，parse error 返回 400 / JSON-RPC `-32700`，不创建会话。中途停止读取时保留响应 socket，保证客户端能收到错误响应。会话 Map 同时记录最后活动时间和正在处理的请求数，每分钟回收空闲至少 30 分钟的会话；有请求在执行时不回收。初始化失败或未建立 session 的 transport 会主动关闭。

## MCP Server Layer

`src/server.ts` 是 MCP server 的核心：

- 创建 `Server`，server name 为 `yuque-mcp`。
- 合并 `userTools`、`bookTools`、`docTools`、`tocTools`、`searchTools`、`noteTools`、`resourceTools`。
- 注册 `tools/list` handler，返回每个 tool 的 name、description 和 JSON Schema。
- 注册 `tools/call` handler，先用 Zod schema parse 参数，再调用对应 tool handler。
- 统一把 tool handler 抛出的错误转换成 MCP error result。

## Tool Layer

`src/tools/` 按业务 domain（领域）拆分 tool：

- `user.ts`: 当前认证用户。
- `search.ts`: 搜索。
- `book.ts`: 知识库。
- `doc.ts`: 文档。
- `toc.ts`: 目录。
- `note.ts`: 小记。
- `resource.ts`: 结构化资源，目前只支持 board。

每个 tool 都遵循同一结构：`description`、`inputSchema`、`handler`。这种 shape 让 tool registry 可以统一生成 `tools/list` 返回值，也让 contract tests 更容易覆盖。

## Service Layer

`src/services/yuque-client.ts` 是语雀 API wrapper：

- 使用 `axios` 创建带 `X-Auth-Token` 的 HTTP client。
- 封装用户、搜索、知识库、文档、YMD/YFM 文档、已发布文档版本、目录、小记和 board resource API。
- 所有 API call 经过统一 error handling，减少 tool handler 对 HTTP 细节的耦合。

`src/services/types.ts` 放语雀 API 返回值和写入参数的 TypeScript 类型。

## Document Content Path

文档内容按请求的 format 和文档类型选择读取或写入路径。

- `markdown` 或未显式指定 format 时，优先通过 `/yfm/docs` 读取。YMD 请求失败或正文为空时，工具查询 legacy document API，以读取表格、数据表等非 Markdown 文档。
- `lake` / `html`（以及 `include_lake: true` 的读取）走 legacy document API `/repos/{repo}/docs/{doc}`。
- Markdown 正文写入走 `/yfm/docs`。纯元数据更新和 Lake/HTML 正文写入走 legacy document API。
- 已发布的历史版本通过 `/doc_versions` 单独查询。

补充约束：

- YMD 读取时传 slug 需要先经 legacy API 解析数字 ID。所有正文更新都先用知识库和文档标识读取详情，校验归属、目标和可写类型，再按已核验的数字 ID 写入。纯元数据更新保持原路径。
- 仅修改小记状态时，先核对小记 ID 及原有 source、html、abstract 三个字段，再原样回传正文。
- markdown body 更新不与 title/slug/public 元数据混在同一次调用；混合传参会显式报错，引导分两次调用，避免跨两条链路的部分更新。

这个设计把用户常用的 Markdown 体验放在 YMD/YFM flow 上，同时保留 Lake/HTML 的兼容路径。

## Design Boundaries

- MCP public surface 以 Zod schema 为入口，以 JSON Schema 暴露给 client。
- Tool handler 只负责参数到业务动作的 glue code（胶水逻辑），不直接散落 HTTP 请求。
- HTTP API 细节集中在 `YuqueClient`，避免每个 tool 重复拼 URL、处理认证和错误。
- 能力是否对外可用，以 `tests/mcp/tool-registry-contract.test.ts` 中的 contract tests 作为重要校验。
