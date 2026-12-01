import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { User } from "../../models/user.ts";

describe("username validation restrictions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const failureMessages = [
    "Username cannot be longer than 64 characters",
    "Username must be at least 2 characters",
    "Username must start with a lowercase letter and only contain lowercase letters, numbers, underscores, hyphens, and periods",
  ];

  it("should throw an error if the username is longer than 64 characters", () => {
    expect(() => User.validations.username("a".repeat(65))).toThrow(
      failureMessages[0]
    );
  });

  it("should throw an error if the username is less than 2 characters", () => {
    expect(() => User.validations.username("a")).toThrow(failureMessages[1]);
  });

  it("should throw an error if the username does not start with a lowercase letter", () => {
    expect(() => User.validations.username("Aa1")).toThrow(failureMessages[2]);
  });

  it("should throw an error if the username contains invalid characters", () => {
    expect(() => User.validations.username("ad-123_456.789*")).toThrow(
      failureMessages[2]
    );
    expect(() => User.validations.username("ad-123_456#456")).toThrow(
      failureMessages[2]
    );
    expect(() => User.validations.username("ad-123_456!456")).toThrow(
      failureMessages[2]
    );
  });

  it("should return the username if it is valid or an email address", () => {
    expect(User.validations.username("a123_456.789@")).toBe("a123_456.789@");
    expect(User.validations.username("a123_456.789@example.com")).toBe(
      "a123_456.789@example.com"
    );
  });

  it("should throw an error if the username is not a string", () => {
    expect(() => User.validations.username(123)).toThrow(failureMessages[2]);
    expect(() => User.validations.username(null)).not.toThrow();
    expect(() => User.validations.username(undefined)).toThrow(
      failureMessages[1]
    );
    expect(() => User.validations.username({})).toThrow(failureMessages[3]);
    expect(() => User.validations.username([])).toThrow(failureMessages[3]);
    expect(() => User.validations.username(true)).not.toThrow();
    expect(() => User.validations.username(false)).not.toThrow();
  });
});

describe("deployment password rules", () => {
  const names = [
    "PASSWORDMINCHAR",
    "PASSWORDMAXCHAR",
    "PASSWORDLOWERCASE",
    "PASSWORDUPPERCASE",
    "PASSWORDNUMERIC",
    "PASSWORDSYMBOL",
    "PASSWORDREQUIREMENTS",
  ];
  const original = Object.fromEntries(
    names.map((key) => [key, process.env[key]])
  );
  beforeEach(() => {
    for (const key of names) delete process.env[key];
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("enforces both inclusive length limits with the default policy", () => {
    for (const value of [null, 12, "", "a".repeat(7), "a".repeat(251)])
      expect(User.checkPasswordComplexity(value).checkedOK).toBe(false);
    for (const length of [8, 250])
      expect(User.checkPasswordComplexity("a".repeat(length)).checkedOK).toBe(
        true
      );
  });

  it("enforces the configured minimum number of matching character classes", () => {
    Object.assign(process.env, {
      PASSWORDNUMERIC: "2",
      PASSWORDSYMBOL: "1",
      PASSWORDUPPERCASE: "1",
      PASSWORDREQUIREMENTS: "2",
    });
    expect(User.checkPasswordComplexity("abcdef12!").checkedOK).toBe(true);
    const rejected = User.checkPasswordComplexity("abcdef12");
    expect(rejected.checkedOK).toBe(false);
    expect(rejected.error).toContain(
      "at least 2 of the complexity requirements"
    );
    delete process.env.PASSWORDREQUIREMENTS;
    expect(User.checkPasswordComplexity("abcdef12!").checkedOK).toBe(false);
  });
});
