import { basename } from "node:path";
import { expect, newApi, test } from "../helpers";
import { assertValidPng, resolveOutputDir } from "./harness";
import {
  SCORECARD_FILENAME,
  captureScorecardPng,
  seedFinishedMatch,
  type ScorecardClient,
} from "./scorecard";

function stubClient(status: number, contentType: string, body: Buffer): ScorecardClient {
  return {
    async get() {
      return {
        status: () => status,
        headers: () => ({ "content-type": contentType }),
        body: async () => body,
        text: async () => body.toString("utf8"),
      };
    },
  };
}

test.describe("capture finished match scorecard copy", () => {
  test("fails loudly on non-200 status, non-PNG content, or empty image", async () => {
    const outDir = resolveOutputDir();

    await expect(
      captureScorecardPng(
        stubClient(404, "application/json", Buffer.from('{"error":"not found"}')),
        1,
        1,
        outDir,
      ),
    ).rejects.toThrow(/404/);

    await expect(
      captureScorecardPng(stubClient(200, "text/html", Buffer.from("<html></html>")), 1, 1, outDir),
    ).rejects.toThrow(/image\/png/);

    await expect(
      captureScorecardPng(stubClient(200, "image/png", Buffer.alloc(0)), 1, 1, outDir),
    ).rejects.toThrow(/empty/i);

    await expect(
      captureScorecardPng(
        stubClient(200, "image/png", Buffer.from("not-a-png-payload")),
        1,
        1,
        outDir,
      ),
    ).rejects.toThrow(/not a valid PNG/);
  });

  test("completes a fictional match and captures its scorecard copy PNG", async ({
    admin,
    baseURL,
  }) => {
    const outDir = resolveOutputDir();
    const seeded = await seedFinishedMatch(admin, baseURL!);
    const publicApi = await newApi(baseURL!);
    try {
      const filePath = await captureScorecardPng(
        publicApi,
        seeded.match.id,
        seeded.targetLane,
        outDir,
      );
      expect(basename(filePath)).toBe(SCORECARD_FILENAME);
      assertValidPng(filePath);
    } finally {
      await publicApi.dispose();
    }
  });
});
