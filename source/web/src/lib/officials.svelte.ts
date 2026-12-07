import { api } from "./api/client";

export type OfficialCandidate = {
  username: string;
  waid: string;
};

export function normalizeWaids(waids: readonly string[]): string[] {
  return waids.map((w) => w.trim()).filter(Boolean);
}

export class OfficialsForm {
  candidates = $state<OfficialCandidate[]>([]);
  refereeWaids = $state<string[]>([]);
  rangeOfficerWaids = $state<string[]>([]);

  constructor(initial: { referees?: readonly string[]; rangeOfficers?: readonly string[] } = {}) {
    this.refereeWaids = [...(initial.referees ?? [])];
    this.rangeOfficerWaids = [...(initial.rangeOfficers ?? [])];
  }

  async load(): Promise<void> {
    const { data } = await api.GET("/api/officials/candidates");
    if (data) this.candidates = data.candidates;
  }

  payload(): { referee_waids: string[]; range_officer_waids: string[] } {
    return {
      referee_waids: normalizeWaids(this.refereeWaids),
      range_officer_waids: normalizeWaids(this.rangeOfficerWaids),
    };
  }
}
