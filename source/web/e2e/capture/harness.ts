import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, type PageScreenshotOptions } from "@playwright/test";

export const CAPTURE_OUT_DIR_ENV = "CAPTURE_OUT_DIR";

export type DisplayMode = "light" | "dark";

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const defaultOutputDir = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../.screenshots",
);

export function resolveOutputDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env[CAPTURE_OUT_DIR_ENV]?.trim();
  return configured ? resolve(configured) : defaultOutputDir;
}

export function prepareOutputDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function assertValidPng(filePath: string): void {
  const stats = statSync(filePath);
  if (stats.size <= pngSignature.byteLength) {
    throw new Error(`Captured PNG is empty or truncated: ${filePath} (${stats.size} bytes)`);
  }
  const header = readFileSync(filePath).subarray(0, pngSignature.byteLength);
  if (!header.equals(pngSignature)) {
    throw new Error(`Captured file is not a valid PNG: ${filePath}`);
  }
}

export function writeCaptureFile(dir: string, filename: string, bytes: Buffer): string {
  if (bytes.byteLength === 0) {
    throw new Error(`Refusing to write empty capture file: ${filename}`);
  }
  prepareOutputDir(dir);
  const filePath = join(dir, filename);
  writeFileSync(filePath, bytes);
  assertValidPng(filePath);
  return filePath;
}

export interface ErrorGuards {
  assertNoErrors: () => void;
}

export function attachErrorGuards(page: Page): ErrorGuards {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(`pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(`console.error: ${message.text()}`);
    }
  });
  return {
    assertNoErrors() {
      if (errors.length > 0) {
        throw new Error(`Browser errors detected during capture:\n${errors.join("\n")}`);
      }
    },
  };
}

export async function setMode(page: Page, mode: DisplayMode): Promise<void> {
  await page.emulateMedia({ colorScheme: mode });
  await page.evaluate((nextMode) => {
    localStorage.setItem("matchmark-theme", nextMode);
  }, mode);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute("content", mode);
}

export async function waitForSettled(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const animations = document.getAnimations();
    await Promise.allSettled(
      animations.map((animation) => {
        if (animation.effect?.getTiming().iterations === Infinity) {
          return Promise.resolve();
        }
        return animation.finished;
      }),
    );
    await new Promise<void>((resolveFrame) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame())),
    );
  });
}

export async function captureScreenshot(
  page: Page,
  dir: string,
  filename: string,
  options: Omit<PageScreenshotOptions, "path"> = {},
): Promise<string> {
  prepareOutputDir(dir);
  await waitForSettled(page);
  const filePath = join(dir, filename);
  await page.screenshot({ path: filePath, animations: "disabled", ...options });
  assertValidPng(filePath);
  return filePath;
}
