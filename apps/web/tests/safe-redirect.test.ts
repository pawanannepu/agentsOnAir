import { describe, expect, it } from "vitest";
import { validateRedirectUrl } from "../src/lib/safe-redirect";

/** What `searchParams.get("redirect_url")` yields for a raw query value. */
function fromQuery(encoded: string): string | null {
  return new URLSearchParams(`redirect_url=${encoded}`).get("redirect_url");
}

describe("validateRedirectUrl", () => {
  it("keeps same-origin paths with query and hash", () => {
    expect(validateRedirectUrl("/tasks?tab=open#run-2")).toBe(
      "/tasks?tab=open#run-2"
    );
    expect(validateRedirectUrl("/invite/abc123")).toBe("/invite/abc123");
  });

  it.each([
    ["tab-smuggled protocol-relative", fromQuery("/%09/evil.com")],
    ["newline-smuggled protocol-relative", fromQuery("/%0A/evil.com")],
    ["carriage return", fromQuery("/%0D/evil.com")],
    ["backslash", "/\\evil.com"],
    ["encoded backslash", fromQuery("/%5Cevil.com")],
    ["protocol-relative", "//evil.com"],
    ["absolute URL", "https://evil.com/tasks"],
    ["javascript URL", "javascript:alert(1)"],
    ["leading space", " /tasks"],
    ["relative path", "tasks"],
  ])("rejects %s", (_label, raw) => {
    expect(validateRedirectUrl(raw, "/fallback")).toBe("/fallback");
  });

  it("never returns a value a browser would send off-site", () => {
    const attempts = [
      "/%09/evil.com",
      "/%5C%5Cevil.com",
      "/.//evil.com",
      "/..//evil.com",
      "/%2F/evil.com",
    ];
    for (const encoded of attempts) {
      const target = validateRedirectUrl(fromQuery(encoded));
      const resolved = new URL(target, "https://app.example");
      expect(resolved.origin).toBe("https://app.example");
    }
  });
});
