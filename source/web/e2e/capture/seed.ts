import type { APIRequestContext } from "@playwright/test";
import {
  addEntry,
  checked,
  createPairing,
  createShooter,
  deviceAction,
  deviceLock,
  loadCourses,
  setCounts,
  setStatus,
  setVisibility,
  type Course,
} from "../helpers";

export const CLASSIFICATION = {
  Unclassified: 0,
  Marksman: 1,
  Sharpshooter: 2,
  Expert: 3,
  Master: 4,
  HighMaster: 5,
} as const;

export type ClassificationLevel = (typeof CLASSIFICATION)[keyof typeof CLASSIFICATION];

export const CAPTURE_CLUB = {
  name: "Fjordvik Pistol Club",
} as const;

export const CAPTURE_RANGE = {
  name: "Fjordvik Outdoor Range",
} as const;

export const CAPTURE_COMPETITION = {
  name: "Nordic Autumn Open",
  start_date: "2026-10-17",
  end_date: "2026-10-18",
} as const;

export const CAPTURE_MATCH = {
  name: "1500 Main Match",
  date: "2026-10-17",
  course: "150",
} as const;

export interface ShotProfile {
  xRatio: number;
  tenRatio: number;
  nineRatio: number;
  eightRatio: number;
}

export interface ShooterSpec {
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

export interface CaptureShooterSpec extends ShooterSpec {
  segmentFourState: "accepted" | "awaiting" | "in_progress";
}

export const CAPTURE_SHOOTERS: readonly CaptureShooterSpec[] = [
  {
    lane: 1,
    last_name: "LINDHOLM",
    first_name: "Astrid",
    country: "NOR",
    club: "Fjordvik Pistol Club",
    waid: "990101",
    category: "Revolver 1500",
    classification: CLASSIFICATION.HighMaster,
    profile: { xRatio: 0.55, tenRatio: 0.35, nineRatio: 0.1, eightRatio: 0 },
    segmentFourState: "accepted",
  },
  {
    lane: 2,
    last_name: "SOLBERG",
    first_name: "Henrik",
    country: "NOR",
    club: "Nordmark Target Club",
    waid: "990102",
    category: "Revolver 1500",
    classification: CLASSIFICATION.HighMaster,
    profile: { xRatio: 0.45, tenRatio: 0.4, nineRatio: 0.15, eightRatio: 0 },
    segmentFourState: "accepted",
  },
  {
    lane: 3,
    last_name: "BERGSTROM",
    first_name: "Maja",
    country: "SWE",
    club: "Vestervik Pistol Club",
    waid: "990103",
    category: "Revolver 1500",
    classification: CLASSIFICATION.Master,
    profile: { xRatio: 0.35, tenRatio: 0.4, nineRatio: 0.2, eightRatio: 0.05 },
    segmentFourState: "awaiting",
  },
  {
    lane: 4,
    last_name: "KALLIO",
    first_name: "Mikko",
    country: "FIN",
    club: "Kallio Target Club",
    waid: "990104",
    category: "Revolver 1500",
    classification: CLASSIFICATION.Expert,
    profile: { xRatio: 0.2, tenRatio: 0.35, nineRatio: 0.3, eightRatio: 0.1 },
    segmentFourState: "in_progress",
  },
  {
    lane: 5,
    last_name: "NORDVIK",
    first_name: "Sander",
    country: "NOR",
    club: "Fjordvik Pistol Club",
    waid: "990105",
    category: "Pistol 1500",
    classification: CLASSIFICATION.Master,
    profile: { xRatio: 0.4, tenRatio: 0.4, nineRatio: 0.15, eightRatio: 0.05 },
    segmentFourState: "accepted",
  },
  {
    lane: 6,
    last_name: "DAHLGREN",
    first_name: "Freja",
    country: "DEN",
    club: "Skagen Pistol Guild",
    waid: "990106",
    category: "Pistol 1500",
    classification: CLASSIFICATION.Master,
    profile: { xRatio: 0.3, tenRatio: 0.4, nineRatio: 0.25, eightRatio: 0.05 },
    segmentFourState: "accepted",
  },
  {
    lane: 7,
    last_name: "VESTERGAARD",
    first_name: "Jonas",
    country: "DEN",
    club: "Aarhus Precision Club",
    waid: "990107",
    category: "Pistol 1500",
    classification: CLASSIFICATION.Expert,
    profile: { xRatio: 0.2, tenRatio: 0.3, nineRatio: 0.35, eightRatio: 0.1 },
    segmentFourState: "awaiting",
  },
  {
    lane: 8,
    last_name: "HOLM",
    first_name: "Ingrid",
    country: "SWE",
    club: "Granvik Shooting Club",
    waid: "990108",
    category: "Pistol 1500",
    classification: CLASSIFICATION.Sharpshooter,
    profile: { xRatio: 0.1, tenRatio: 0.25, nineRatio: 0.35, eightRatio: 0.2 },
    segmentFourState: "in_progress",
  },
];

export function scorerLaneFor(lanes: readonly number[], targetLane: number): number {
  const idx = lanes.indexOf(targetLane);
  if (idx === -1) {
    throw new Error(`Lane ${targetLane} not found in match lanes`);
  }
  return lanes[(idx - 1 + lanes.length) % lanes.length];
}

export function ringCountsForSegment(shots: number, profile: ShotProfile, variance = 0) {
  const x = Math.max(0, Math.min(shots, Math.round(shots * profile.xRatio) + variance));
  const remAfterX = shots - x;
  const ten = Math.min(remAfterX, Math.round(shots * profile.tenRatio));
  const remAfterTen = remAfterX - ten;
  const nine = Math.min(remAfterTen, Math.round(shots * profile.nineRatio));
  const remAfterNine = remAfterTen - nine;
  const eight = Math.min(remAfterNine, Math.round(shots * profile.eightRatio));
  const seven = remAfterNine - eight;
  return { x, "10": ten, "9": nine, "8": eight, "7": seven, "0": 0, miss: 0 };
}

export async function seedClubAndRange(api: APIRequestContext) {
  await checked(
    await api.put("/api/club", { data: { name: CAPTURE_CLUB.name } }),
    "set club settings",
  );
  const { ranges } = await checked<{ ranges: { id: number; name: string }[] }>(
    await api.get("/api/ranges"),
    "list ranges",
  );
  const existing = ranges.find((r) => r.name.toLowerCase() === CAPTURE_RANGE.name.toLowerCase());
  if (existing) {
    return existing;
  }
  const { id } = await checked<{ id: number }>(
    await api.post("/api/ranges", { data: { name: CAPTURE_RANGE.name } }),
    "create range",
  );
  return { id, name: CAPTURE_RANGE.name };
}

export async function setEntryClassification(
  api: APIRequestContext,
  matchId: number,
  entryId: number,
  level: ClassificationLevel,
) {
  await checked(
    await api.put(`/api/matches/${matchId}/entries/${entryId}/classification`, {
      data: { classification_at_match: level, class: level },
    }),
    `set entry ${entryId} classification`,
  );
}

export async function startNextSegment(api: APIRequestContext, matchId: number) {
  return checked<{ current_segment: number }>(
    await api.post(`/api/matches/${matchId}/next-segment`),
    "start next segment",
  );
}

export interface SeededEntry<T extends ShooterSpec = CaptureShooterSpec> {
  spec: T;
  shooterId: number;
  entryId: number;
}

export interface SeededMatch<T extends ShooterSpec = ShooterSpec> {
  range: { id: number; name: string };
  competition: { id: number; name: string };
  match: { id: number; name: string; date: string; course: string };
  course: Course;
  entries: SeededEntry<T>[];
  pairings: Map<number, { id: number; lane: number; token: string }>;
}

export interface SeededLiveMatch extends SeededMatch<CaptureShooterSpec> {
  currentSegment: number;
}

async function ensureShooter(api: APIRequestContext, spec: ShooterSpec) {
  const { shooters } = await checked<{ shooters: { id: number; waid?: string }[] }>(
    await api.get("/api/shooters"),
    "list shooters",
  );
  const existing = shooters.find((s) => s.waid === spec.waid);
  if (existing) {
    return existing;
  }
  return createShooter(api, {
    last_name: spec.last_name,
    first_name: spec.first_name,
    country: spec.country,
    club: spec.club,
    waid: spec.waid,
  });
}

export async function seedActiveMatch<T extends ShooterSpec>(
  api: APIRequestContext,
  shooters: readonly T[],
): Promise<SeededMatch<T>> {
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

  const entries: SeededEntry<T>[] = [];
  for (const spec of shooters) {
    const shooter = await ensureShooter(api, spec);
    const entryId = await addEntry(api, matchId, shooter.id, spec.lane, spec.category);
    entries.push({ spec, shooterId: shooter.id, entryId });
  }

  await setStatus(api, matchId, "active");

  for (const entry of entries) {
    await setEntryClassification(api, matchId, entry.entryId, entry.spec.classification);
  }

  const pairings = new Map<number, { id: number; lane: number; token: string }>();
  for (const entry of entries) {
    pairings.set(entry.spec.lane, await createPairing(api, matchId, entry.spec.lane));
  }

  return {
    range,
    competition: { id: competitionId, name: CAPTURE_COMPETITION.name },
    match: { id: matchId, ...CAPTURE_MATCH },
    course,
    entries,
    pairings,
  };
}

export async function seedLiveMatch(
  api: APIRequestContext,
  baseURL: string,
): Promise<SeededLiveMatch> {
  const seeded = await seedActiveMatch(api, CAPTURE_SHOOTERS);
  const { match, course, entries, pairings } = seeded;

  const completedSegments = 3;
  for (let segment = 1; segment <= completedSegments; segment++) {
    if (segment > 1) {
      await startNextSegment(api, match.id);
    }
    const shots = course.segmentShots[segment - 1];
    for (const [index, entry] of entries.entries()) {
      const variance = ((index + segment) % 3) - 1;
      const counts = ringCountsForSegment(shots, entry.spec.profile, variance);
      await setCounts(api, match.id, entry.entryId, segment, counts, true);
    }
  }

  const { current_segment: currentSegment } = await startNextSegment(api, match.id);
  const lanes = entries.map((e) => e.spec.lane);
  const currentShots = course.segmentShots[currentSegment - 1];

  for (const entry of entries) {
    const counts = ringCountsForSegment(currentShots, entry.spec.profile, 0);
    const scorerLane = scorerLaneFor(lanes, entry.spec.lane);
    const scorerPairing = pairings.get(scorerLane);
    if (!scorerPairing) {
      throw new Error(`Missing pairing for scorer lane ${scorerLane}`);
    }
    if (entry.spec.segmentFourState === "accepted") {
      const targetPairing = pairings.get(entry.spec.lane);
      if (!targetPairing) {
        throw new Error(`Missing pairing for target lane ${entry.spec.lane}`);
      }
      await deviceLock(baseURL, scorerPairing.token, currentSegment, counts);
      await deviceAction(baseURL, targetPairing.token, currentSegment, "accept");
    } else if (entry.spec.segmentFourState === "awaiting") {
      await deviceLock(baseURL, scorerPairing.token, currentSegment, counts);
    }
  }

  return {
    ...seeded,
    currentSegment,
  };
}
