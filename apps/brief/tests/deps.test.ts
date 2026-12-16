import { afterAll, describe, expect, test } from "bun:test";
import { serverFetch } from "@/lib/deps";

const server = Bun.serve({
  port: 0,
  fetch: (request) =>
    new URL(request.url).pathname === "/moved"
      ? Response.redirect("http://example.test/", 307)
      : Response.json({
          length: request.headers.get("content-length"),
          chunked: request.headers.get("transfer-encoding"),
        }),
});
afterAll(() => server.stop());

describe("the server fetch", () => {
  test("send a streamed Request body with Content-Length", async () => {
    // How Next's server fetch passes on a Request it re-wraps: a stream of unknown length.
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"model":"m"}'));
        controller.close();
      },
    });
    const streamed = new Request(server.url, { method: "POST", body });
    expect(await (await serverFetch(streamed)).json()).toEqual({ length: "13", chunked: null });
  });

  test("refuse to follow a redirect", async () => {
    await expect(serverFetch(new URL("/moved", server.url))).rejects.toThrow();
  });
});
