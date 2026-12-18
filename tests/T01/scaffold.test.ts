import { describe, expect, it } from "vitest";
import { cn } from "@/lib/utils";

describe("scaffold", () => {
  it("cn merges tailwind classes", () => {
    expect(cn("p-2", "p-4", false && "hidden")).toBe("p-4");
  });
  it("fixtures mode is on by default", () => {
    expect(process.env.USE_FIXTURES).toBe("1");
  });
});
