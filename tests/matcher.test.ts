import { describe, expect, it } from 'bun:test';
import { MatchImpossibleError, canSolveSecretSanta, solveSecretSanta } from '../server/matcher.ts';

describe('Secret Santa matcher', () => {
  it('produces valid exclusion-respecting derangements across 100 randomized runs', () => {
    const ids = ['isla', 'tom', 'ru', 'ana', 'soren', 'maren', 'callum', 'freya', 'nils'];
    const exclusions = [
      { a: 'tom', b: 'ru' },
      { a: 'isla', b: 'callum' },
      { a: 'ana', b: 'soren' },
    ];

    for (let trial = 0; trial < 100; trial++) {
      const { assignments } = solveSecretSanta(ids, exclusions);
      expect(assignments.size).toBe(ids.length);

      const receivers = new Set<string>();
      for (const giver of ids) {
        const receiver = assignments.get(giver);
        expect(receiver).toBeDefined();
        expect(receiver).not.toBe(giver);
        receivers.add(receiver!);
      }
      expect(receivers.size).toBe(ids.length);

      for (const ex of exclusions) {
        expect(assignments.get(ex.a)).not.toBe(ex.b);
        expect(assignments.get(ex.b)).not.toBe(ex.a);
      }
    }
  });

  it('prefers a single unbroken Hamiltonian gift cycle on lightly constrained graphs', () => {
    const ids = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
    const exclusions = [
      { a: '2', b: '3' },
      { a: '1', b: '7' },
    ];
    const result = solveSecretSanta(ids, exclusions);
    expect(result.singleCycle).toBe(true);
  });

  it('falls back cleanly to constrained derangement when a single cycle is impossible', () => {
    // Two disjoint cliques of 3: {a,b,c} and {d,e,f} — valid derangements exist, 6-cycle does not.
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const exclusions = [];
    for (const x of ['a', 'b', 'c']) {
      for (const y of ['d', 'e', 'f']) {
        exclusions.push({ a: x, b: y });
      }
    }

    const result = solveSecretSanta(ids, exclusions);
    expect(result.singleCycle).toBe(false);
    expect(result.assignments.size).toBe(6);
    for (const x of ['a', 'b', 'c']) {
      expect(['a', 'b', 'c']).toContain(result.assignments.get(x)!);
      expect(result.assignments.get(x)).not.toBe(x);
    }
    for (const y of ['d', 'e', 'f']) {
      expect(['d', 'e', 'f']).toContain(result.assignments.get(y)!);
      expect(result.assignments.get(y)).not.toBe(y);
    }
  });

  it('throws MatchImpossibleError for impossible constraints or < 2 villagers', () => {
    expect(() => solveSecretSanta(['only-one'], [])).toThrow(MatchImpossibleError);
    // 3 villagers with A-B excluded forces both A and B to gift C -> impossible
    expect(() => solveSecretSanta(['a', 'b', 'c'], [{ a: 'a', b: 'b' }])).toThrow(
      MatchImpossibleError,
    );
    expect(canSolveSecretSanta(['a', 'b', 'c'], [{ a: 'a', b: 'b' }])).toBe(false);
  });
});
