import type { APIRequestContext } from "@playwright/test";
import {
  addEntry,
  createPairing,
  createShooter,
  deviceAction,
  deviceLock,
  loadCourses,
  setStatus,
  setVisibility,
} from "../helpers";
import { writeCaptureFile } from "./harness";
import {
  CAPTURE_COMPETITION,
  CAPTURE_MATCH,
  CLASSIFICATION,
  ringCountsForSegment,
  seedClubAndRange,
  setEntryClassification,
  startNextSegment,
  type ClassificationLevel,
  type ShotProfile,
} from "./seed";

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export const SCORECARD_FILENAME = "scorecard.png";

interface FinishedShooterSpec {
  lane: number;
  last_name: string;
  first_name: string;
  country: string;
  club: string;
  waid: string;
  category: string;
  classification: ClassificationLevel;
  profile: ShotProfile;
}

const SCORECARD_SHOOTERS: readonly FinishedShooterSpec[] = [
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

async function checked<T>(
  response: Awaited<ReturnType<APIRequestContext["get"]>>,
  what: string,
): Promise<T> {
  if (!response.ok()) {
    throw new Error(`${what} failed: ${response.status()} ${await response.text()}`);
  }
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export interface SeededFinishedMatch {
  match: { id: number; name: string; date: string; course: string };
  targetLane: number;
}

export async function seedFinishedMatch(
  api: APIRequestContext,
  baseURL: string,
): Promise<SeededFinishedMatch> {
  const courses = await loadCourses(api);
  const course = courses.find((c) => c.key === CAPTURE_MATCH.course);
  if (!course) {
    throw new Error(`Course ${CAPTURE_MATCH.course} not found in rulebook`);
  }

  const range = await seedClubAndRange(api);
  const { id: competitionId } = await checked<{ id: number }>(
    await api.post("/api/competitions", {
      data: {
        name: CAPTURE_COMPETITION.name,
        start_date: CAPTURE_COMPETITION.start_date,
        end_date: CAPTURE_COMPETITION.end_date,
        range_id: range.id,
      },
    }),
    "create competition",
  );

  const { id: matchId } = await checked<{ id: number }>(
    await api.post("/api/matches", {
      data: {
        competition_id: competitionId,
        name: CAPTURE_MATCH.name,
        date: CAPTURE_MATCH.date,
        course: course.key,
        classified: true,
      },
    }),
    "create match",
  );

  await setVisibility(api, matchId, {
    show_names: true,
    show_clubs: true,
    show_countries: true,
    show_segment_scores: true,
    show_ring_counts: true,
    group_by_category: true,
  });

  const entries: { spec: FinishedShooterSpec; entryId: number }[] = [];
  for (const spec of SCORECARD_SHOOTERS) {
    const shooter = await createShooter(api, {
      last_name: spec.last_name,
      first_name: spec.first_name,
      country: spec.country,
      club: spec.club,
      waid: spec.waid,
    });
    const entryId = await addEntry(api, matchId, shooter.id, spec.lane, spec.category);
    entries.push({ spec, entryId });
  }

  await setStatus(api, matchId, "active");

  for (const entry of entries) {
    await setEntryClassification(api, matchId, entry.entryId, entry.spec.classification);
  }

  const pairings = new Map<number, { id: number; lane: number; token: string }>();
  for (const entry of entries) {
    pairings.set(entry.spec.lane, await createPairing(api, matchId, entry.spec.lane));
  }

  for (let segment = 1; segment <= course.segments; segment++) {
    if (segment > 1) {
      await startNextSegment(api, matchId);
    }
    const shots = course.segmentShots[segment - 1];
    for (const [index, entry] of entries.entries()) {
      const scorerLane = entries[(index + 1) % entries.length].spec.lane;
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
    match: { id: matchId, ...CAPTURE_MATCH },
    targetLane: SCORECARD_SHOOTERS[0].lane,
  };
}

export interface ScorecardResponse {
  status: () => number;
  headers: () => Record<string, string>;
  body: () => Promise<Buffer>;
  text: () => Promise<string>;
}

export interface ScorecardClient {
  get: (url: string) => Promise<ScorecardResponse>;
}

export async function captureScorecardPng(
  client: ScorecardClient,
  matchId: number,
  lane: number,
  outDir: string,
  filename = SCORECARD_FILENAME,
): Promise<string> {
  const path = `/api/scorer/scorecard/${matchId}/${lane}?format=png`;
  const response = await client.get(path);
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
  if (bytes.byteLength === 0) {
    throw new Error(`Scorecard copy request ${path} returned an empty image`);
  }
  if (
    bytes.byteLength <= pngSignature.byteLength ||
    !bytes.subarray(0, pngSignature.byteLength).equals(pngSignature)
  ) {
    throw new Error(`Scorecard copy request ${path} returned data that is not a valid PNG`);
  }

  return writeCaptureFile(outDir, filename, bytes);
}
