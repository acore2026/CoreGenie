import { describe, expect, it } from "vitest";

import {
  fillSourceWindow,
  messageArrayCompressor,
} from "../../../utils/helpers/chat/index.ts";

describe("chat prompt compression", () => {
  it("backfills distinct sources from recent history, including repairable legacy JSON", () => {
    const history = [
      { response: '{sources:[{"id":"b","score":1,"text":"second"}]}' },
    ];
    const current = { id: "a", score: 1, text: "first" };
    expect(
      fillSourceWindow({ nDocs: 2, searchResults: [current], history })
        .contextTexts
    ).toEqual(["first", "second"]);
  });
  it("retains typed image content and leaves the caller's history in order", async () => {
    const image = {
      type: "image_url",
      image_url: { url: "data:image/png;base64,aA==" },
    };
    const messages = [
      { role: "system", content: "s" },
      { role: "user", content: [image] },
    ];
    const history = ["a", "b"].map((prompt, id) => ({
      id,
      prompt,
      response: JSON.stringify({ text: prompt }),
    }));
    const budget = {
      model: "gpt-4",
      promptWindowLimit: () => 100,
      limits: { user: 70, system: 15, history: 15 },
    };
    const result = await messageArrayCompressor(budget, messages, history);
    expect(result.at(-1)).toEqual(messages[1]);
    expect(result.slice(1, -1).map((message) => message.content)).toEqual([
      "a",
      "a",
      "b",
      "b",
    ]);
    expect(history.map((item) => item.prompt)).toEqual(["a", "b"]);
    expect(messages).toHaveLength(2);
  });
});
