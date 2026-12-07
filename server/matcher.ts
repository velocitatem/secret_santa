export class MatchImpossibleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MatchImpossibleError';
  }
}

export interface ExclusionPair {
  a: string;
  b: string;
}

export interface SolveResult {
  assignments: Map<string, string>;
  singleCycle: boolean;
}

function cryptoRandomInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  const arr = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  while (true) {
    crypto.getRandomValues(arr);
    if (arr[0] < limit) {
      return arr[0] % maxExclusive;
    }
  }
}

export function cryptoShuffle<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = cryptoRandomInt(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function buildAllowedMap(
  participantIds: readonly string[],
  exclusions: readonly ExclusionPair[],
): Map<string, string[]> {
  const uniqueIds = Array.from(new Set(participantIds));
  const forbidden = new Map<string, Set<string>>();

  for (const id of uniqueIds) {
    forbidden.set(id, new Set([id]));
  }

  for (const ex of exclusions) {
    if (forbidden.has(ex.a) && forbidden.has(ex.b)) {
      forbidden.get(ex.a)!.add(ex.b);
      forbidden.get(ex.b)!.add(ex.a);
    }
  }

  const allowed = new Map<string, string[]>();
  for (const id of uniqueIds) {
    const forb = forbidden.get(id)!;
    const valid = uniqueIds.filter((candidate) => !forb.has(candidate));
    allowed.set(id, valid);
  }
  return allowed;
}

export function isSingleCycle(assignments: Map<string, string>): boolean {
  const n = assignments.size;
  if (n === 0) return false;
  const start = assignments.keys().next().value as string;
  const visited = new Set<string>();
  let current: string | undefined = start;
  while (current !== undefined && !visited.has(current)) {
    visited.add(current);
    current = assignments.get(current);
  }
  return visited.size === n && current === start;
}

function tryHamiltonianCycle(
  ids: readonly string[],
  allowed: Map<string, string[]>,
): Map<string, string> | null {
  const n = ids.length;
  // Start from the most constrained participant for faster pruning
  const start = [...ids].sort((a, b) => allowed.get(a)!.length - allowed.get(b)!.length)[0];
  const visited = new Set<string>([start]);
  const path: string[] = [start];
  let steps = 0;
  const maxSteps = 25_000;

  const allowedSet = new Map<string, Set<string>>();
  for (const [k, v] of allowed) {
    allowedSet.set(k, new Set(v));
  }

  function dfs(current: string): boolean {
    if (++steps > maxSteps) return false;
    if (path.length === n) {
      return allowedSet.get(current)!.has(start);
    }

    const candidates = cryptoShuffle(
      allowed.get(current)!.filter((next) => !visited.has(next)),
    );

    // Light Warnsdorff-style tie-break: prefer neighbors with fewer unvisited options
    candidates.sort((a, b) => {
      const degA = allowed.get(a)!.filter((x) => !visited.has(x)).length;
      const degB = allowed.get(b)!.filter((x) => !visited.has(x)).length;
      return degA - degB;
    });

    for (const next of candidates) {
      visited.add(next);
      path.push(next);
      if (dfs(next)) return true;
      path.pop();
      visited.delete(next);
    }
    return false;
  }

  if (!dfs(start)) return null;

  const assignments = new Map<string, string>();
  for (let i = 0; i < path.length; i++) {
    assignments.set(path[i], path[(i + 1) % path.length]);
  }
  return assignments;
}

function tryGeneralDerangement(
  ids: readonly string[],
  allowed: Map<string, string[]>,
): Map<string, string> | null {
  // MRV order: givers with fewest options first
  const givers = cryptoShuffle(ids).sort(
    (a, b) => allowed.get(a)!.length - allowed.get(b)!.length,
  );
  const usedReceivers = new Set<string>();
  const assignments = new Map<string, string>();
  let steps = 0;
  const maxSteps = 50_000;

  function canStillComplete(fromIdx: number): boolean {
    for (let i = fromIdx; i < givers.length; i++) {
      const options = allowed.get(givers[i])!;
      let hasOption = false;
      for (const candidate of options) {
        if (!usedReceivers.has(candidate)) {
          hasOption = true;
          break;
        }
      }
      if (!hasOption) return false;
    }
    return true;
  }

  function backtrack(idx: number): boolean {
    if (++steps > maxSteps) return false;
    if (idx === givers.length) return true;

    const giver = givers[idx];
    const candidates = cryptoShuffle(
      allowed.get(giver)!.filter((c) => !usedReceivers.has(c)),
    );

    for (const receiver of candidates) {
      usedReceivers.add(receiver);
      assignments.set(giver, receiver);
      if (canStillComplete(idx + 1) && backtrack(idx + 1)) {
        return true;
      }
      assignments.delete(giver);
      usedReceivers.delete(receiver);
    }
    return false;
  }

  return backtrack(0) ? assignments : null;
}

export function solveSecretSanta(
  participantIds: readonly string[],
  exclusions: readonly ExclusionPair[],
): SolveResult {
  const uniqueIds = Array.from(new Set(participantIds));
  if (uniqueIds.length < 2) {
    throw new MatchImpossibleError(
      'At least 2 villagers are needed before drawing Secret Santa pairings.',
    );
  }

  const allowed = buildAllowedMap(uniqueIds, exclusions);
  for (const id of uniqueIds) {
    if (allowed.get(id)!.length === 0) {
      throw new MatchImpossibleError(
        'One or more villagers have every possible recipient excluded. Remove an exclusion rule and try again.',
      );
    }
  }

  // Pass 1: prefer a single unbroken Hamiltonian gift cycle
  const cycle = tryHamiltonianCycle(uniqueIds, allowed);
  if (cycle) {
    return { assignments: cycle, singleCycle: true };
  }

  // Pass 2: general constrained derangement fallback
  const derangement = tryGeneralDerangement(uniqueIds, allowed);
  if (derangement) {
    return {
      assignments: derangement,
      singleCycle: isSingleCycle(derangement),
    };
  }

  throw new MatchImpossibleError(
    'No valid Secret Santa pairing exists under the current exclusion rules.',
  );
}

export function canSolveSecretSanta(
  participantIds: readonly string[],
  exclusions: readonly ExclusionPair[],
): boolean {
  try {
    solveSecretSanta(participantIds, exclusions);
    return true;
  } catch (err) {
    if (err instanceof MatchImpossibleError) return false;
    throw err;
  }
}
