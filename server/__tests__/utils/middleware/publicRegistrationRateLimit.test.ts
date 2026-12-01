import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  publicRegistrationRateLimit,
  MAX_ATTEMPTS,
  attempts,
} from "../../../utils/middleware/publicRegistrationRateLimit.ts";

function responseMock() {
  return {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
}

describe("public registration rate limiter", () => {
  beforeEach(() => attempts.clear());

  it("allows requests through the configured limit", () => {
    const request = { ip: "192.0.2.10" };
    const response = responseMock();
    const next = vi.fn();

    for (let index = 0; index < MAX_ATTEMPTS; index += 1)
      publicRegistrationRateLimit(request, response, next);

    expect(next).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(response.status).not.toHaveBeenCalled();
  });

  it("returns 429 after the configured limit", () => {
    const request = { ip: "192.0.2.11" };
    const response = responseMock();
    const next = vi.fn();

    for (let index = 0; index <= MAX_ATTEMPTS; index += 1)
      publicRegistrationRateLimit(request, response, next);

    expect(response.status).toHaveBeenCalledWith(429);
    expect(response.setHeader).toHaveBeenCalledWith(
      "Retry-After",
      expect.any(String)
    );
  });
});
