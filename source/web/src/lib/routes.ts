import type { Component } from "svelte";

export type LazyRouteKind = "spectator" | "results" | "scorecard" | "scorer" | "admin";
export type RouteKind = LazyRouteKind | "not-found";
export type RouteLoader = () => Promise<{ default: Component }>;
export type RouteLoaders = Record<LazyRouteKind, RouteLoader>;

export function routeKind(path: string): RouteKind {
  if (path === "/") return "spectator";
  if (path === "/results" || path.startsWith("/results/")) return "results";
  if (path.startsWith("/scorecard/")) return "scorecard";
  if (path === "/score") return "scorer";
  if (path === "/admin" || path.startsWith("/admin/")) return "admin";
  return "not-found";
}

export const defaultRouteLoaders: RouteLoaders = {
  spectator: () => import("../routes/Spectator.svelte"),
  results: () => import("../routes/Results.svelte"),
  scorecard: () => import("../routes/Scorecard.svelte"),
  scorer: () => import("../routes/Scorer.svelte"),
  admin: () => import("../admin/Admin.svelte"),
};
