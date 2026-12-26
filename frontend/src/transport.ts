/** How a question reaches the backend. The demo build puts demo/transport.ts in its place. */
export const send = (path: string, init?: RequestInit): Promise<Response> =>
  fetch(`/api/v1${path}`, init)
