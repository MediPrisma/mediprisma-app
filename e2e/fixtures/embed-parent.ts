import http from 'node:http'

/** The one local origin the dev CSP lets frame the app. */
export const EMBED_PARENT = 'http://localhost:5001/'

/** Serves `body` there as the framing page, waiting its turn: specs in other workers use the same port. */
export async function serveEmbedParent(body: string): Promise<http.Server> {
  const server = http.createServer((_, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(body) })
  for (;;) {
    const listening = await new Promise<boolean>((resolve, reject) => {
      const failed = (error: NodeJS.ErrnoException) => error.code === 'EADDRINUSE' ? resolve(false) : reject(error)
      server.once('error', failed)
      server.listen(5001, () => { server.off('error', failed); resolve(true) })
    })
    if (listening) return server
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}
