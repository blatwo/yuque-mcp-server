import { createServer as createMCPServer } from './server.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { MISSING_TOKEN_MESSAGE, resolveYuqueBaseURL, resolveYuqueToken } from './config.js';

const resolvedToken = resolveYuqueToken();

if (!resolvedToken) {
  console.error(MISSING_TOKEN_MESSAGE);
  process.exit(1);
}

// Re-bind after the guard so hoisted functions see a plain string type.
const token: string = resolvedToken;

const baseURL = resolveYuqueBaseURL();
const port = Number(process.env.PORT) || 3000;
// Bind to loopback by default; set HOST explicitly to expose the server on other interfaces.
const host = process.env.HOST || '127.0.0.1';
const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';

// A stateful StreamableHTTPServerTransport serves exactly one MCP session,
// so each session gets its own transport + MCP server pair.
const MAX_INITIALIZE_BYTES = 1024 * 1024;
const SESSION_IDLE_MS = 30 * 60 * 1000;
const transports = new Map<
  string,
  { transport: StreamableHTTPServerTransport; lastActivity: number; activeRequests: number }
>();

class HttpRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: number
  ) {
    super(message);
  }
}

const sessionCleanup = setInterval(() => {
  for (const [sid, session] of transports) {
    if (session.activeRequests === 0 && Date.now() - session.lastActivity >= SESSION_IDLE_MS) {
      transports.delete(sid);
      session.transport.close().catch((error) => console.error('Session cleanup error:', error));
    }
  }
}, 60 * 1000);
sessionCleanup.unref();

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  if (Number(req.headers['content-length']) > MAX_INITIALIZE_BYTES) {
    req.resume();
    throw new HttpRequestError('Initialization body exceeds 1 MiB', 413, -32000);
  }
  // Do not destroy the socket when stopping early: the client must receive the 413 response.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    bytes += buffer.length;
    if (bytes > MAX_INITIALIZE_BYTES) {
      req.resume();
      throw new HttpRequestError('Initialization body exceeds 1 MiB', 413, -32000);
    }
    chunks.push(buffer);
  }
  const raw = Buffer.concat(chunks).toString('utf-8');
  try {
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    throw new HttpRequestError('Parse error: invalid JSON', 400, -32700);
  }
}

function sendJsonRpcError(res: ServerResponse, status: number, code: number, message: string) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id: null }));
}

async function handleHttpRequest(req: IncomingMessage, res: ServerResponse) {
  const sessionId = req.headers['mcp-session-id'];

  if (typeof sessionId === 'string') {
    const session = transports.get(sessionId);
    if (!session) {
      sendJsonRpcError(res, 404, -32001, 'Session not found');
      return;
    }
    session.activeRequests++;
    try {
      await session.transport.handleRequest(req, res);
    } finally {
      session.activeRequests--;
      session.lastActivity = Date.now();
    }
    return;
  }

  if (req.method !== 'POST') {
    sendJsonRpcError(res, 400, -32000, 'Bad Request: Mcp-Session-Id header is required');
    return;
  }

  const body = await readJsonBody(req);
  if (!isInitializeRequest(body)) {
    sendJsonRpcError(res, 400, -32000, 'Bad Request: expected an initialize request');
    return;
  }

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    // Validate the Host header on local deployments so malicious web pages
    // cannot reach the server through DNS rebinding.
    enableDnsRebindingProtection: isLoopback,
    allowedHosts: isLoopback
      ? [
          '127.0.0.1',
          `127.0.0.1:${port}`,
          'localhost',
          `localhost:${port}`,
          '[::1]',
          `[::1]:${port}`,
        ]
      : undefined,
    onsessioninitialized: (sid) => {
      transports.set(sid, { transport, lastActivity: Date.now(), activeRequests: 1 });
    },
  });
  transport.onclose = () => {
    if (transport.sessionId) {
      transports.delete(transport.sessionId);
    }
  };

  const mcpServer = createMCPServer(token, baseURL);
  try {
    await mcpServer.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (error) {
    await transport.close();
    throw error;
  }
  if (transport.sessionId) {
    const session = transports.get(transport.sessionId);
    if (session) {
      session.activeRequests--;
      session.lastActivity = Date.now();
    }
  } else {
    await transport.close();
  }
}

const httpServer = createServer((req, res) => {
  handleHttpRequest(req, res).catch((error) => {
    if (error instanceof HttpRequestError) {
      sendJsonRpcError(res, error.status, error.code, error.message);
      return;
    }
    console.error('Request handling error:', error);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.end('Internal Server Error');
    }
  });
});

httpServer.listen(port, host, () => {
  console.log(`Yuque MCP Server running on http://${host}:${port}`);
});
