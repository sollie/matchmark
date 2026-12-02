import type { APIRequestContext } from "@playwright/test";
import { deviceAction, deviceLock } from "../helpers";
import { assertValidPngBytes, writeCaptureFile } from "./harness";
import {
  CLASSIFICATION,
  ringCountsForSegment,
  scorerLaneFor,
  seedActiveMatch,
  startNextSegment,
  type ShooterSpec,
} from "./seed";

export const SCORECARD_FILENAME = "scorecard.png";

const SCORECARD_SHOOTERS: readonly ShooterSpec[] = [
  {
    lane: 1,
    last_name: "SOLVANG",
    first_name: "Elena",
    country: "NOR",
    club: "Fjordvik Pistol Club",
    waid: "990201",
    category: "Revolver 1500",
    classification: CLASSIFICATION.HighMaster,
    profile: { xRatio: 0.55, tenRatio: 0.35, nineRatio: 0.1, eightRatio: 0 },
  },
  {
    lane: 2,
    last_name: "NYGAARD",
    first_name: "Oskar",
    country: "NOR",
    club: "Nordmark Target Club",
    waid: "990202",
    category: "Revolver 1500",
    classification: CLASSIFICATION.Master,
    profile: { xRatio: 0.4, tenRatio: 0.4, nineRatio: 0.15, eightRatio: 0.05 },
  },
];

export interface SeededFinishedMatch {
  match: { id: number; name: string; date: string; course: string };
  targetLane: number;
}

export async function seedFinishedMatch(
  api: APIRequestContext,
  baseURL: string,
): Promise<SeededFinishedMatch> {
  const { match, course, entries, pairings } = await seedActiveMatch(api, SCORECARD_SHOOTERS);
  const lanes = entries.map((e) => e.spec.lane);

  for (let segment = 1; segment <= course.segments; segment++) {
    if (segment > 1) {
      await startNextSegment(api, match.id);
    }
    const shots = course.segmentShots[segment - 1];
    for (const [index, entry] of entries.entries()) {
      const scorerLane = scorerLaneFor(lanes, entry.spec.lane);
      const scorerPairing = pairings.get(scorerLane);
      if (!scorerPairing) {
        throw new Error(`Missing pairing for scorer lane ${scorerLane}`);
      }
      const variance = ((index + segment) % 3) - 1;
      const counts = ringCountsForSegment(shots, entry.spec.profile, variance);
      await deviceLock(baseURL, scorerPairing.token, segment, counts);
    }
    for (const entry of entries) {
      const shooterPairing = pairings.get(entry.spec.lane);
      if (!shooterPairing) {
        throw new Error(`Missing pairing for shooter lane ${entry.spec.lane}`);
      }
      await deviceAction(baseURL, shooterPairing.token, segment, "accept");
    }
  }

  return {
    match,
    targetLane: SCORECARD_SHOOTERS[0].lane,
  };
}

export async function captureScorecardPng(
  api: APIRequestContext,
  matchId: number,
  lane: number,
  outDir: string,
  filename = SCORECARD_FILENAME,
): Promise<string> {
  const path = `/api/scorer/scorecard/${matchId}/${lane}?format=png`;
  const response = await api.get(path);
  const status = response.status();
  if (status !== 200) {
    const detail = (await response.text()).trim();
    throw new Error(
      `Scorecard copy request ${path} failed with HTTP ${status}${detail ? `: ${detail}` : ""}`,
    );
  }

  const contentType = response.headers()["content-type"] ?? "";
  if (!contentType.toLowerCase().startsWith("image/png")) {
    throw new Error(
      `Scorecard copy request ${path} returned non-PNG content-type: ${contentType || "(missing)"} (expected image/png)`,
    );
  }

  const bytes = await response.body();
  assertValidPngBytes(bytes, path);
  return writeCaptureFile(outDir, filename, bytes);
}
