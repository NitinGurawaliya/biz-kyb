import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (f: string) => readFileSync(path.join(root, f), "utf8");
const pkg = JSON.parse(read("package.json"));
const deps = { ...pkg.dependencies, ...pkg.devDependencies };

describe("T01 QA scaffold", () => {
  it("has required scripts", () => {
    for (const s of ["dev", "build", "typecheck", "lint", "test", "verify", "smoke"]) {
      expect(pkg.scripts[s], s).toBeTruthy();
    }
  });
  it("has required dependencies", () => {
    for (const d of ["prisma", "@prisma/client", "@ai-sdk/google-vertex", "ai", "zod", "p-limit", "cheerio", "@modelcontextprotocol/sdk", "tailwindcss", "vitest"]) {
      expect(deps[d], d).toBeTruthy();
    }
  });
  it("has no stray 'cn' package", () => {
    expect(deps["cn"]).toBeUndefined();
  });
  it("tsconfig strict with @ alias; vitest alias", () => {
    expect(read("tsconfig.json")).toMatch(/"strict":\s*true/);
    expect(read("tsconfig.json")).toMatch(/"@\/\*"/);
    expect(read("vitest.config.ts")).toMatch(/"@"/);
  });
  it("gitignore rules", () => {
    const ignored = (p: string) => {
      try { execSync(`git check-ignore -q ${p}`, { cwd: root }); return true; } catch { return false; }
    };
    expect(ignored(".env.local")).toBe(true);
    expect(ignored(".env")).toBe(true);
    expect(ignored(".env.example")).toBe(false);
    expect(ignored("data/x.json")).toBe(true);
    expect(ignored("data/README.md")).toBe(false);
    expect(ignored("node_modules")).toBe(true);
  });
  it("no secrets/data tracked", () => {
    const files = execSync("git ls-files", { cwd: root }).toString().split("\n");
    expect(files.filter((f) => /^\.env(\..*)?$/.test(f) && f !== ".env.example")).toEqual([]);
    expect(files.filter((f) => f.startsWith("data/") && f !== "data/README.md")).toEqual([]);
  });
  it("shadcn components and page", () => {
    for (const c of ["button", "card", "badge", "input", "table", "tabs"]) {
      expect(existsSync(path.join(root, `components/ui/${c}.tsx`)), c).toBe(true);
    }
    expect(read("app/page.tsx")).toMatch(/TrustGate/);
  });
  it("first commit exists", () => {
    const log = execSync("git log --format=%s", { cwd: root }).toString();
    expect(log).toMatch(/T01: Scaffold/);
  });
});
