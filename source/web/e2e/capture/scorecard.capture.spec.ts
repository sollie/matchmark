import { basename } from "node:path";
import { expect, newApi, test } from "../helpers";
import { assertValidPng, resolveOutputDir } from "./harness";
import { SCORECARD_FILENAME, captureScorecardPng, seedFinishedMatch } from "./scorecard";

test.describe("capture finished match scorecard copy", () => {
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
