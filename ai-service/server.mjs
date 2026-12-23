import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createHash, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { firebaseStore } from './firebase.mjs';
import { toolsFor } from './tools.mjs';

const hash = (value) => createHash('sha256').update(value).digest();
const rejected = '操作未完成。請檢查授權、欄位、ID 及最新版本。請先查詢原 ID 再重試。';
export function createApp(
  config,
  storeFactory = firebaseStore,
  log = (event) => console.log(JSON.stringify(event)),
) {
  const { clients, oauth, ownerUid } = config;
  if (!ownerUid || !clients?.length) throw Error('Missing configuration');
  const seen = new Set();
  for (const c of clients) {
    if (
      !c.uid ||
      c.uid === ownerUid ||
      !c.email ||
      !c.password ||
      !/^[A-Za-z0-9_-]{1,40}$/.test(c.provider || '') ||
      (!c.tokenHash && !(oauth && c.subject && c.clientId)) ||
      (c.tokenHash && !/^[a-f0-9]{64}$/.test(c.tokenHash))
    )
      throw Error('Invalid connector');
    for (const value of [
      'uid:' + c.uid,
      'email:' + c.email,
      c.tokenHash && 'token:' + c.tokenHash,
      c.clientId && 'client:' + c.clientId,
    ].filter(Boolean)) {
      if (seen.has(value)) throw Error('Duplicate connector');
      seen.add(value);
    }
  }
  const app = express();
  app.disable('x-powered-by');
  const tools = new Map(clients.map((c) => [c, toolsFor({ ...c, store: storeFactory(config, c) })]));
  let jwks, metadata;
  if (oauth) {
    for (const s of [oauth.jwks, oauth.issuer, oauth.resource])
      if (new URL(s).protocol !== 'https:') throw Error('HTTPS required');
    jwks = createRemoteJWKSet(new URL(oauth.jwks));
    metadata = new URL('/.well-known/oauth-protected-resource/mcp', oauth.resource).href;
    app.get(
      ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource'],
      (_, res) =>
        res.json({
          resource: oauth.resource,
          authorization_servers: [oauth.issuer],
          scopes_supported: ['note.read', 'note.submit'],
        }),
    );
  }
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('Origin');
    if (origin && !(config.origins || []).includes(origin)) return res.sendStatus(403);
    next();
  });
  app.use(rateLimit({ windowMs: 60000, limit: 120, standardHeaders: true, legacyHeaders: false }));
  app.use(async (req, res, next) => {
    const token = /^Bearer ([^\s]+)$/i.exec(req.get('Authorization') || '')?.[1];
    let client;
    if (token) {
      client = clients.find(
        (c) => c.tokenHash && timingSafeEqual(hash(token), Buffer.from(c.tokenHash, 'hex')),
      );
      if (client) req.write = client.readOnly !== true;
      else if (jwks) {
        try {
          const { payload } = await jwtVerify(token, jwks, {
            issuer: oauth.issuer,
            audience: oauth.resource,
            algorithms: ['RS256', 'ES256'],
            requiredClaims: ['exp', 'sub', 'client_id', 'scope'],
          });
          const scopes = payload.scope.split(' ');
          if (scopes.includes('note.read'))
            client = clients.find((c) => c.subject === payload.sub && c.clientId === payload.client_id);
          req.write = client?.readOnly !== true && scopes.includes('note.submit');
        } catch {
          /* Never echo credentials or upstream errors. */
        }
      }
    }
    if (!client) {
      res.set('WWW-Authenticate', metadata ? 'Bearer resource_metadata="' + metadata + '"' : 'Bearer');
      return res.sendStatus(401);
    }
    req.tools = Object.entries(tools.get(client)).filter(([, tool]) => !tool.write || req.write);
    req.run = async (name, tool, input) => {
      const audit = { at: new Date().toISOString(), provider: client.provider, tool: name };
      try {
        const result = await tool.execute(tool.schema.parse(input));
        log({ ...audit, ok: true });
        return result;
      } catch {
        log({ ...audit, ok: false });
        throw Error(rejected);
      }
    };
    next();
  });
  app.use(express.json({ limit: '192kb' }));
  app.post('/v1/:name', async (req, res) => {
    const pair = req.tools.find(([name]) => name === req.params.name);
    if (!pair) return res.sendStatus(404);
    try {
      res.json(await req.run(...pair, req.body));
    } catch {
      res.status(409).json({ error: rejected });
    }
  });
  app.post('/mcp', async (req, res) => {
    const server = new McpServer({ name: 'note', version: '2.0.0' });
    for (const [name, tool] of req.tools)
      server.registerTool(
        name,
        {
          description: tool.description,
          inputSchema: tool.schema,
          annotations: { readOnlyHint: !tool.write, destructiveHint: false, openWorldHint: false },
        },
        async (args) => {
          try {
            return { content: [{ type: 'text', text: JSON.stringify(await req.run(name, tool, args)) }] };
          } catch {
            return { isError: true, content: [{ type: 'text', text: rejected }] };
          }
        },
      );
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => server.close().catch(() => {}));
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all('/mcp', (_, res) => res.set('Allow', 'POST').sendStatus(405));
  app.use((err, req, res, next) => {
    if (!res.headersSent) res.status(400).json({ error: rejected });
  });
  return app;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let config;
  try {
    config = JSON.parse(process.env.NOTE_CONFIG || '{}');
  } catch {
    throw Error('NOTE_CONFIG must be valid JSON');
  }
  const app = createApp(config);
  app.listen(Number(process.env.PORT || 8080), '0.0.0.0');
}
