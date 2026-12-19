import { describe, expect, it } from "vitest";
import { readCappedBody } from "./read-capped";

function streamOf(chunks: Uint8Array[]) {
  const state = { taken: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>(
    {
      pull(c) {
        const next = chunks[state.taken];
        if (!next) return c.close();
        state.taken += 1;
        c.enqueue(next);
      },
      cancel() {
        state.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { body, state };
}
const bytes = (n: number, fill = 0x41) => new Uint8Array(n).fill(fill);

describe("readCappedBody", () => {
  it("returns an empty body for a request with none", async () => {
    expect(await readCappedBody(null, 10)).toEqual(new Uint8Array(0));
  });

  it("joins the chunks of a body at or under the cap", async () => {
    const { body } = streamOf([bytes(4, 0x31), bytes(6, 0x32)]);
    const out = await readCappedBody(body, 10);
    expect(out && new TextDecoder().decode(out)).toBe("1111222222");
  });

  it("returns null at the first byte over the cap, and cancels the stream so nothing more is taken", async () => {
    const { body, state } = streamOf([bytes(6), bytes(6), bytes(6), bytes(6)]);
    expect(await readCappedBody(body, 10)).toBeNull();
    expect(state.taken).toBe(2);
    expect(state.cancelled).toBe(true);
  });

  it("counts bytes, not chunks: one chunk bigger than the cap is refused", async () => {
    const { body, state } = streamOf([bytes(11)]);
    expect(await readCappedBody(body, 10)).toBeNull();
    expect(state.cancelled).toBe(true);
  });
});
