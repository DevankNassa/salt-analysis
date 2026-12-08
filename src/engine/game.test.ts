import { describe, expect, it } from 'vitest';
import { SECTIONS } from '../chem/procedure';
import type { IonId } from '../chem/types';
import { SALTS, saltById } from '../chem/salts';
import { MAX_STRIKES, correctAction, grid, matchOutcome, newGame, reduce, shelf, type GameState } from './game';
import { dailySaltId } from './daily';

function solve(saltId: string): GameState {
  let s = newGame(saltId, 'practice');
  for (let i = 0; i < 200 && s.status === 'playing'; i++) {
    const action = correctAction(s);
    if (!action) throw new Error(`${saltId}: stuck in phase ${s.phase}`);
    s = reduce(s, action);
  }
  return s;
}

describe('every salt in the pool', () => {
  for (const salt of SALTS) {
    it(`${salt.formula} is solvable by following the procedure`, () => {
      const s = solve(salt.id);
      expect(s.status).toBe('won');
      expect(s.strikes).toBe(0);
      expect(s.found).toEqual({ anion: salt.anion, cation: salt.cation });
    });
  }

  it('has unique ids and formulas, and distractors never equal the answer', () => {
    expect(new Set(SALTS.map((s) => s.id)).size).toBe(SALTS.length);
    expect(new Set(SALTS.map((s) => s.formula)).size).toBe(SALTS.length);
    for (const s of SALTS) {
      expect(new Set(s.distractors).size).toBe(3);
      expect(s.distractors).not.toContain(s.formula);
    }
  });
});

describe('procedure data', () => {
  it('every step has exactly one outcome for every salt', () => {
    for (const section of SECTIONS) {
      for (const step of [...section.chain, ...section.confirms]) {
        for (const salt of SALTS) {
          const n = step.outcomes.filter((o) => o.match(salt)).length;
          expect(n, `${step.id} × ${salt.id}`).toBe(1);
        }
      }
    }
  });

  it('every candidate an outcome can produce has a confirmatory test', () => {
    for (const section of SECTIONS) {
      for (const step of section.chain) {
        for (const o of step.outcomes) {
          for (const ion of o.candidates ?? []) {
            expect(
              section.confirms.some((t) => t.forIons.includes(ion)),
              `${ion} from ${step.id}`,
            ).toBe(true);
          }
        }
      }
    }
  });
});

describe('confirmatory tests on ions they are not meant for', () => {
  // Salts in the pool that visibly react with these reagents (chemistry review, 2026-12-08).
  // None of them may get the "nothing happens" negative.
  const REACTS: Record<string, string[]> = {
    kmno4: ['nh4i', 'nh4br'],
    'pbac-solution': ['nh4i', 'nh4br', 'nh4cl', 'fecl3', 'bacl2', 'nh43po4', 'nh42c2o4'],
    'ki-starch': ['fecl3', 'cuso4', 'cuno32', 'pbno32', 'pbac2'],
    naoh: [
      'al2so43', 'alno33', 'pbno32', 'pbac2', 'mgso4', 'mgco3', 'mgac2',
      'fecl3', 'cuso4', 'cuno32', 'nicl2', 'niso4', 'cocl2', 'cono32',
    ],
  };
  const confirms = SECTIONS.flatMap((s) => s.confirms);

  for (const [testId, saltIds] of Object.entries(REACTS)) {
    it(`${testId} shows the real reaction, not "nothing happens"`, () => {
      const test = confirms.find((t) => t.id === testId)!;
      const negative = test.outcomes.find((o) => o.id === 'negative')!;
      for (const id of saltIds) {
        const o = matchOutcome(test, saltById(id));
        expect(o.id, `${testId} × ${id}`).not.toBe('negative');
        expect(o.observation, `${testId} × ${id}`).not.toBe(negative.observation);
        expect(o.result, `${testId} × ${id}`).not.toBe('positive');
        expect(o.confirms, `${testId} × ${id}`).toBeUndefined();
      }
    });
  }

  it('no outcome confirms or suggests an ion the salt does not contain', () => {
    for (const section of SECTIONS) {
      for (const step of [...section.chain, ...section.confirms]) {
        for (const salt of SALTS) {
          const o = matchOutcome(step, salt);
          const ions: IonId[] = [salt.anion, salt.cation];
          if (o.confirms) expect(ions, `${step.id} × ${salt.id}`).toContain(o.confirms);
          if (o.candidates) expect(o.candidates.some((c) => ions.includes(c)), `${step.id} × ${salt.id}`).toBe(true);
        }
      }
    }
  });

  it('a look-alike result (Al³⁺ with NaOH) does not confirm Zn²⁺', () => {
    // Not reachable by legal play today; force Zn²⁺ into the running to exercise the engine.
    let s = solveUntil('al2so43', (st) => st.sectionIndex === 2 && st.candidates !== null);
    s = { ...s, candidates: ['Zn', 'Al'] };
    s = reduce(s, { type: 'card', id: 'naoh' });
    const row = s.rows.at(-1)!;
    expect(row.stepId).toBe('naoh');
    expect(row.correctObservation).toBe('White ppt, dissolves in excess NaOH');
    expect(row.result).not.toBe('positive');
    expect(row.correctInference).not.toMatch(/confirmed/);
    s = reduce(s, { type: 'observation', text: row.correctObservation });
    s = reduce(s, { type: 'inference', text: row.correctInference });
    expect(s.candidates).toEqual(['Al']);
    expect(s.found.cation).toBeUndefined();
    for (let i = 0; i < 50 && s.status === 'playing'; i++) s = reduce(s, correctAction(s)!);
    expect(s.status).toBe('won');
    expect(s.found.cation).toBe('Al');
  });
});

describe('procedure enforcement', () => {
  it('blocks skipping a group and costs a strike', () => {
    let s = solveUntil('cuso4', (st) => st.sectionIndex === 2);
    s = reduce(s, { type: 'card', id: 'g2' });
    expect(s.strikes).toBe(1);
    expect(s.phase).toBe('reagent');
    expect(s.event).toMatchObject({ type: 'wrong-card', reason: 'order' });
    expect(shelf(s).chain.find((c) => c.id === 'g2')?.crossed).toBe(true);
  });

  it('blocks confirmatory tests before a positive result', () => {
    let s = solveUntil('cuso4', (st) => st.sectionIndex === 2);
    s = reduce(s, { type: 'card', id: 'kscn' });
    expect(s.event).toMatchObject({ type: 'wrong-card', reason: 'confirm-early' });
  });

  it('enforces Ba → Sr → Ca order in Group V', () => {
    let s = solveUntil('cacl2', (st) => st.candidates?.length === 3);
    s = reduce(s, { type: 'card', id: 'nh42c2o4' });
    expect(s.event).toMatchObject({ type: 'wrong-card', reason: 'prereq' });
  });

  it('wrong observations cost strikes and six strikes ends the game', () => {
    let s = solveUntil('nh4cl', (st) => st.phase === 'observe');
    const wrong = s.rows[0].observationOptions.filter((o) => o !== s.rows[0].correctObservation);
    for (const w of wrong) s = reduce(s, { type: 'observation', text: w });
    expect(s.strikes).toBe(Math.min(wrong.length, MAX_STRIKES));
    expect(s.status).toBe(wrong.length >= MAX_STRIKES ? 'lost' : 'playing');
  });

  it('builds a share grid with a result line', () => {
    const s = solve('fecl3');
    const g = grid(s);
    expect(g.map((l) => l.label)).toEqual(['Prelim', 'Anion', 'Cation', 'Result']);
    expect(g.at(-1)!.squares).toEqual(['🟩']);
  });
});

describe('daily', () => {
  it('cycles through the whole pool before repeating', () => {
    const ids = Array.from({ length: SALTS.length }, (_, i) => dailySaltId(i + 1));
    expect(new Set(ids).size).toBe(SALTS.length);
  });
});

function solveUntil(saltId: string, stop: (s: GameState) => boolean): GameState {
  let s = newGame(saltId, 'practice');
  for (let i = 0; i < 200 && !stop(s); i++) s = reduce(s, correctAction(s)!);
  return s;
}
