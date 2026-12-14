import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** A route's response: a body served as HTML, or a function that writes the response itself. */
export type Route = string | ((req: IncomingMessage, res: ServerResponse) => void);

export interface TestServer {
  /** `http://127.0.0.1:<port>`, without a trailing slash. */
  origin: string;
  close: () => Promise<void>;
}

/** Serves routes by path on 127.0.0.1 and a free port. Unknown paths get a 404. */
export async function serve(routes: Record<string, Route>): Promise<TestServer> {
  const server = createServer((req, res) => {
    const route = routes[new URL(req.url ?? '/', 'http://localhost').pathname];
    if (route === undefined) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    } else if (typeof route === 'string') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(route);
    } else {
      route(req, res);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

/** A route that serves CSS. */
export function css(body: string): Route {
  return (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/css' }).end(body);
  };
}
