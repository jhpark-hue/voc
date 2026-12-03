import type { Server } from "node:http";

export async function drainAndSave(server: Server, closeConnections: () => void, flush: () => Promise<void>) {
  // Stop new requests, then finish accepted HTTP work before the final snapshot.
  const drained = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    closeConnections();
    await Promise.race([
      drained.then(flush),
      new Promise<never>((_resolve, reject) => {
        deadline = setTimeout(() => { server.closeAllConnections(); reject(new Error("HTTP shutdown timed out")); }, 15_000);
      }),
    ]);
  } finally {
    if (deadline) clearTimeout(deadline);
  }
}
