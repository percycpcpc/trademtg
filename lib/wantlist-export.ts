import type { Want } from "./client-types";
import { colorGroup, colorSections, rarityOrder, typeGroup, typeSections } from "./ux";

export type ExportFilter =
  | { kind: "all" }
  | { kind: "unoffered" }
  | { kind: "offerer"; memberId: string };

export type ExportSort = "default" | "name" | "set" | "type" | "color";

export class ExportParamError extends Error {
  constructor(
    public status: number,
    public code: "INVALID_EXPORT_FILTER" | "INVALID_EXPORT_SORT" | "INVALID_ID",
    message: string,
  ) {
    super(message);
  }
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const VALID_SORTS = new Set<ExportSort>(["default", "name", "set", "type", "color"]);

const compareCi = (a: string, b: string) =>
  a.localeCompare(b, "en", { sensitivity: "base" });

function compareCollectorNo(a: string, b: string): number {
  const numA = /^\d+$/.test(a) ? Number(a) : NaN;
  const numB = /^\d+$/.test(b) ? Number(b) : NaN;
  if (!Number.isNaN(numA) && !Number.isNaN(numB)) {
    return numA - numB;
  }
  return a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
}

function typeRank(typeLine: string | null): number {
  const index = typeSections.indexOf(typeGroup(typeLine));
  return index === -1 ? typeSections.length : index;
}

function colorRank(want: Pick<Want, "colors">): number {
  const index = colorSections.indexOf(colorGroup(want));
  return index === -1 ? colorSections.length : index;
}

export function filterWantsForExport<T extends Pick<Want, "offers">>(
  wants: T[],
  filter: ExportFilter,
): T[] {
  if (filter.kind === "all") return [...wants];
  if (filter.kind === "unoffered") {
    return wants.filter((want) => !want.offers.some((offer) => offer.status === "open"));
  }
  return wants.filter((want) =>
    want.offers.some(
      (offer) => offer.status === "open" && offer.offerer.id === filter.memberId,
    ),
  );
}

export function sortWantsForExport<T extends Want>(
  wants: T[],
  sort: ExportSort,
): T[] {
  const copy = [...wants];
  if (sort === "default") return copy;
  if (sort === "name") {
    return copy.sort(
      (a, b) =>
        compareCi(a.cardName, b.cardName) ||
        compareCi(a.setCode, b.setCode) ||
        compareCollectorNo(a.collectorNo, b.collectorNo),
    );
  }
  if (sort === "set") {
    return copy.sort(
      (a, b) =>
        compareCi(a.setCode, b.setCode) ||
        compareCollectorNo(a.collectorNo, b.collectorNo) ||
        compareCi(a.cardName, b.cardName),
    );
  }
  if (sort === "type") {
    return copy.sort(
      (a, b) =>
        typeRank(a.typeLine) - typeRank(b.typeLine) ||
        compareCi(a.cardName, b.cardName),
    );
  }
  return copy.sort(
    (a, b) =>
      colorRank(a) - colorRank(b) ||
      (rarityOrder[a.rarity] ?? 9) - (rarityOrder[b.rarity] ?? 9) ||
      compareCi(a.cardName, b.cardName),
  );
}

export function formatWantExportLine(
  want: Pick<Want, "qty" | "cardName" | "setCode" | "anyVersion">,
): string {
  return want.anyVersion
    ? `${want.qty} ${want.cardName}`
    : `${want.qty} ${want.cardName} (${want.setCode.toUpperCase()})`;
}

export function buildExportText(
  wants: Pick<Want, "qty" | "cardName" | "setCode" | "anyVersion">[],
  unresolvedImports: { rawText: string }[],
  filterKind: ExportFilter["kind"],
): string {
  const lines = wants.map(formatWantExportLine);
  if (filterKind === "all") {
    for (const line of unresolvedImports) {
      lines.push(`# unresolved: ${line.rawText.replace(/\s+/g, " ")}`);
    }
    if (!unresolvedImports.length) {
      lines.push("# 0 unresolved line(s) excluded");
    }
  }
  return lines.length ? lines.join("\n") + "\n" : "";
}

export function parseExportQuery(searchParams: URLSearchParams): {
  filter: ExportFilter;
  sort: ExportSort;
} {
  const rawFilter = searchParams.get("filter") ?? "all";
  const rawSort = searchParams.get("sort") ?? "default";

  let filter: ExportFilter;
  if (rawFilter === "all") {
    filter = { kind: "all" };
  } else if (rawFilter === "unoffered") {
    filter = { kind: "unoffered" };
  } else if (rawFilter === "offerer") {
    const memberId = searchParams.get("offerer");
    if (!memberId || !UUID_RE.test(memberId)) {
      throw new ExportParamError(
        400,
        "INVALID_ID",
        "A valid offerer member ID is required when filter=offerer",
      );
    }
    filter = { kind: "offerer", memberId };
  } else {
    throw new ExportParamError(
      400,
      "INVALID_EXPORT_FILTER",
      "Export filter must be all, unoffered, or offerer",
    );
  }

  if (!VALID_SORTS.has(rawSort as ExportSort)) {
    throw new ExportParamError(
      400,
      "INVALID_EXPORT_SORT",
      "Export sort must be default, name, set, type, or color",
    );
  }

  return { filter, sort: rawSort as ExportSort };
}

export function buildExportUrl(
  memberId: string,
  filter: ExportFilter,
  sort: ExportSort,
): string {
  const base = `/api/members/${memberId}/export`;
  if (filter.kind === "all" && sort === "default") return base;
  const params = new URLSearchParams();
  if (filter.kind !== "all") {
    params.set("filter", filter.kind);
    if (filter.kind === "offerer") {
      params.set("offerer", filter.memberId);
    }
  }
  if (sort !== "default") {
    params.set("sort", sort);
  }
  return `${base}?${params.toString()}`;
}

export function exportOfferers(
  wants: Pick<Want, "offers">[],
): { id: string; name: string; count: number }[] {
  const counts = new Map<string, { id: string; name: string; count: number }>();
  for (const want of wants) {
    const seenOnWant = new Set<string>();
    for (const offer of want.offers) {
      if (offer.status !== "open" || seenOnWant.has(offer.offerer.id)) continue;
      seenOnWant.add(offer.offerer.id);
      const current = counts.get(offer.offerer.id) ?? {
        id: offer.offerer.id,
        name: offer.offerer.name,
        count: 0,
      };
      current.count += 1;
      counts.set(offer.offerer.id, current);
    }
  }
  return [...counts.values()].sort((a, b) => compareCi(a.name, b.name));
}
