import { api } from "./api/client";
import { failure } from "./api/util";
import type { components } from "./api/schema";

export type Shooter = components["schemas"]["Shooter"];
export type ShooterInput = components["schemas"]["ShooterInput"];
export type Wa1500Shooter = components["schemas"]["Wa1500Shooter"];
export type ShooterImportInput = components["schemas"]["ShooterImportInput"];
export type Wa1500Mode = "wa1500" | "manual";
export type ImportAction = "created" | "updated";
export type ImportExtra = { update_shooter_id?: number; create_new?: boolean };

export type SearchOutcome =
  | { kind: "ok"; results: Wa1500Shooter[] }
  | { kind: "unavailable"; error: string }
  | { kind: "error"; error: string };

export type ImportOutcome =
  | { kind: "saved"; shooter: Shooter; action: ImportAction }
  | { kind: "conflict"; candidates: Shooter[] }
  | { kind: "archived"; shooter: Shooter }
  | { kind: "error"; error: string };

export type UnarchiveOutcome = { kind: "ok" } | { kind: "error"; error: string };

export type CreateOutcome = { kind: "ok"; shooter: Shooter } | { kind: "error"; error: string };

export type Wa1500Client = {
  search(query: string): Promise<SearchOutcome>;
  importShooter(body: ShooterImportInput): Promise<ImportOutcome>;
  unarchive(shooterId: number): Promise<UnarchiveOutcome>;
  createShooter(body: ShooterInput): Promise<CreateOutcome>;
};

async function fetchShooter(
  shooterID: number,
): Promise<{ ok: true; shooter: Shooter } | { ok: false; error: string }> {
  const result = await api.GET("/api/shooters/{shooterID}", {
    params: { path: { shooterID } },
  });
  if (!result.data) return { ok: false, error: failure(result) };
  return { ok: true, shooter: result.data };
}

export const apiWa1500Client: Wa1500Client = {
  async search(q) {
    const result = await api.GET("/api/wa1500/search", { params: { query: { q } } });
    if (result.data) return { kind: "ok", results: result.data.results };
    const error = failure(result);
    if (result.response.status === 503) return { kind: "unavailable", error };
    return { kind: "error", error };
  },

  async importShooter(body) {
    const result = await api.POST("/api/shooters/import", { body });
    if (result.response.status === 409 && result.error && "candidates" in result.error) {
      return { kind: "conflict", candidates: result.error.candidates };
    }
    if (result.response.status === 409 && result.error && "shooter" in result.error) {
      return { kind: "archived", shooter: result.error.shooter };
    }
    if (!result.data) return { kind: "error", error: failure(result) };
    const fetched = await fetchShooter(result.data.id);
    if (!fetched.ok) return { kind: "error", error: fetched.error };
    return { kind: "saved", shooter: fetched.shooter, action: result.data.action };
  },

  async unarchive(shooterID) {
    const result = await api.POST("/api/shooters/{shooterID}/unarchive", {
      params: { path: { shooterID } },
    });
    if (!result.response.ok) return { kind: "error", error: failure(result) };
    return { kind: "ok" };
  },

  async createShooter(body) {
    const result = await api.POST("/api/shooters", { body });
    if (!result.data) return { kind: "error", error: failure(result) };
    const fetched = await fetchShooter(result.data.id);
    if (!fetched.ok) return { kind: "error", error: fetched.error };
    return { kind: "ok", shooter: fetched.shooter };
  },
};

export type Wa1500ImportOptions = {
  query?: string;
  initialMode?: Wa1500Mode;
  multi?: boolean;
  onSaved?: (shooter: Shooter) => void;
  onClose?: () => void;
  client?: Wa1500Client;
};

function importBody(hit: Wa1500Shooter): ShooterImportInput {
  return {
    waid: hit.waid,
    first_name: hit.first_name,
    last_name: hit.last_name,
    country: hit.country,
    club: hit.club,
  };
}

export type NameConflict = { hit: Wa1500Shooter; candidates: Shooter[] };
export type ArchivedMatch = { hit: Wa1500Shooter; shooter: Shooter; extra: ImportExtra };
export type BulkProgress = { done: number; total: number };
export type BulkResult = {
  total: number;
  imported: number;
  conflicted: number;
  failed: number;
};

export class Wa1500ImportWorkflow {
  mode = $state<Wa1500Mode>("wa1500");
  query = $state("");
  hits = $state<Wa1500Shooter[]>([]);
  searched = $state(false);
  searching = $state(false);
  busy = $state(false);
  error = $state("");
  pendingConflict = $state<NameConflict | null>(null);
  archivedMatch = $state<ArchivedMatch | null>(null);
  importedWaids = $state<Record<string, ImportAction>>({});
  confirmingBulk = $state(false);
  bulkProgress = $state<BulkProgress | null>(null);
  bulkResult = $state<BulkResult | null>(null);

  readonly #client: Wa1500Client;
  readonly #initialMode: Wa1500Mode;
  readonly #multi: boolean;
  readonly #onSaved?: (shooter: Shooter) => void;
  readonly #onClose?: () => void;

  constructor(options: Wa1500ImportOptions = {}) {
    this.#client = options.client ?? apiWa1500Client;
    this.#initialMode = options.initialMode ?? "wa1500";
    this.#multi = options.multi ?? false;
    this.#onSaved = options.onSaved;
    this.#onClose = options.onClose;
    this.mode = this.#initialMode;
    this.query = options.query ?? "";
  }

  pendingHits = $derived(this.hits.filter((h) => !this.importedWaids[h.waid]));
  pendingHasExisting = $derived(this.pendingHits.some((h) => h.exists));

  bulkSummary = $derived.by(() => {
    if (!this.bulkResult) return "";
    const { total, imported, conflicted, failed } = this.bulkResult;
    const skipped = conflicted + failed;
    if (skipped > 0) {
      return `Imported ${imported} of ${total}. ${skipped} ${skipped === 1 ? "needs" : "need"} individual review.`;
    }
    return `Imported ${imported} ${imported === 1 ? "shooter" : "shooters"}.`;
  });

  title = $derived(
    this.pendingConflict
      ? "Name already exists"
      : this.archivedMatch
        ? "Archived shooter"
        : this.mode === "manual"
          ? "Add shooter manually"
          : "Import from WA1500",
  );

  #completeSave(shooter: Shooter, importedHit?: { waid: string; action: ImportAction }): void {
    if (importedHit && this.#multi) {
      this.importedWaids = { ...this.importedWaids, [importedHit.waid]: importedHit.action };
      this.#onSaved?.(shooter);
      return;
    }
    this.#onSaved?.(shooter);
    this.#onClose?.();
  }

  async init(): Promise<void> {
    if (this.mode === "wa1500" && this.query.trim()) {
      await this.search();
    }
  }

  async search(): Promise<void> {
    const q = this.query.trim();
    if (!q) return;
    this.error = "";
    this.confirmingBulk = false;
    this.bulkResult = null;
    this.searching = true;
    const result = await this.#client.search(q);
    this.searching = false;
    this.searched = true;
    if (result.kind === "ok") {
      this.hits = result.results;
      return;
    }
    this.hits = [];
    this.error = result.error;
    if (result.kind === "unavailable") this.mode = "manual";
  }

  async importHit(hit: Wa1500Shooter, extra: ImportExtra = {}): Promise<void> {
    this.error = "";
    this.archivedMatch = null;
    this.busy = true;
    const result = await this.#client.importShooter({ ...importBody(hit), ...extra });
    this.busy = false;
    if (result.kind === "conflict") {
      this.pendingConflict = { hit, candidates: result.candidates };
      return;
    }
    if (result.kind === "archived") {
      this.pendingConflict = null;
      this.archivedMatch = { hit, shooter: result.shooter, extra };
      return;
    }
    if (result.kind === "error") {
      this.pendingConflict = null;
      this.error = result.error;
      return;
    }
    this.pendingConflict = null;
    this.#completeSave(result.shooter, { waid: hit.waid, action: result.action });
  }

  async resolveConflictWithUpdate(shooterId: number): Promise<void> {
    if (!this.pendingConflict) return;
    await this.importHit(this.pendingConflict.hit, { update_shooter_id: shooterId });
  }

  async resolveConflictWithCreate(): Promise<void> {
    if (!this.pendingConflict) return;
    await this.importHit(this.pendingConflict.hit, { create_new: true });
  }

  cancelConflict(): void {
    this.pendingConflict = null;
    this.error = "";
  }

  async unarchiveAndImport(): Promise<void> {
    if (!this.archivedMatch) return;
    const { hit, shooter, extra } = this.archivedMatch;
    this.error = "";
    this.busy = true;
    const result = await this.#client.unarchive(shooter.id);
    this.busy = false;
    if (result.kind === "error") {
      this.error = result.error;
      return;
    }
    await this.importHit(hit, extra);
  }

  cancelArchived(): void {
    this.archivedMatch = null;
    this.error = "";
  }

  requestBulkImport(): void {
    if (this.pendingHits.length > 0) this.confirmingBulk = true;
  }

  cancelBulkImport(): void {
    this.confirmingBulk = false;
  }

  async confirmBulkImport(): Promise<void> {
    const batch = [...this.pendingHits];
    if (batch.length === 0) return;
    this.confirmingBulk = false;
    this.error = "";
    this.bulkResult = null;
    this.busy = true;
    this.bulkProgress = { done: 0, total: batch.length };
    let imported = 0;
    let conflicted = 0;
    let failed = 0;
    for (const h of batch) {
      const result = await this.#client.importShooter(importBody(h));
      if (result.kind === "saved") {
        this.#completeSave(result.shooter, { waid: h.waid, action: result.action });
        imported++;
      } else if (result.kind === "conflict" || result.kind === "archived") {
        conflicted++;
      } else {
        failed++;
      }
      this.bulkProgress = { done: imported + conflicted + failed, total: batch.length };
    }
    this.busy = false;
    this.bulkProgress = null;
    this.bulkResult = { total: batch.length, imported, conflicted, failed };
  }

  switchMode(next: Wa1500Mode): void {
    this.mode = next;
    this.error = "";
    this.confirmingBulk = false;
    this.bulkResult = null;
  }

  async saveManual(body: ShooterInput): Promise<void> {
    this.error = "";
    this.busy = true;
    const result = await this.#client.createShooter(body);
    this.busy = false;
    if (result.kind === "error") {
      this.error = result.error;
      return;
    }
    this.#completeSave(result.shooter);
  }

  reset(options?: { query?: string; mode?: Wa1500Mode }): void {
    this.mode = options?.mode ?? this.#initialMode;
    this.query = options?.query ?? "";
    this.hits = [];
    this.searched = false;
    this.searching = false;
    this.busy = false;
    this.error = "";
    this.pendingConflict = null;
    this.archivedMatch = null;
    this.importedWaids = {};
    this.confirmingBulk = false;
    this.bulkProgress = null;
    this.bulkResult = null;
  }
}
