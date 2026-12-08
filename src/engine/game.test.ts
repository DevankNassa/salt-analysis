import { describe, expect, it } from 'vitest';
import { SECTIONS } from '../chem/procedure';
import type { IonId, Salt } from '../chem/types';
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
    chromyl: ['nh4br', 'nh4i'],
    'brown-ring': ['nh4br', 'nh4i'],
    'fecl3-neutral': ['nh4i'],
    ferrocyanide: ['nicl2', 'niso4', 'cocl2', 'cono32'],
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

  it('SO₂ turning lime water milky does not prove CO₃²⁻ (latent: no sulphite salt in the pool yet)', () => {
    const sulphite: Salt = {
      id: 'nh42so3',
      name: 'Ammonium sulphite',
      formula: '(NH₄)₂SO₃',
      cation: 'NH4',
      anion: 'SO3',
      colour: 'white',
      solubleInWater: true,
      syllabus: ['cbse'],
      distractors: ['NH₄SO₃', '(NH₄)₃SO₃', 'NH₄(SO₃)₂'],
    };
    const limewater = confirms.find((t) => t.id === 'limewater')!;
    const o = matchOutcome(limewater, sulphite);
    expect(o.observation).toBe('Lime water turns milky');
    expect(o.result).not.toBe('positive');
    expect(o.confirms).toBeUndefined();
    expect(o.inference).toMatch(/not proved/);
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

describe('second chemistry pass (2026-12-08)', () => {
  const step = (sectionId: string, id: string) => {
    const sec = SECTIONS.find((x) => x.id === sectionId)!;
    return [...sec.chain, ...sec.confirms].find((t) => t.id === id)!;
  };

  it('dil. H₂SO₄ shows the white sulphate ppt for Pb²⁺/Ba²⁺/Sr²⁺ salts without changing the NCERT observation', () => {
    const dil = step('anion', 'dil-h2so4');
    for (const id of ['pbno32', 'bacl2', 'bano32', 'srcl2', 'srno32']) {
      const o = matchOutcome(dil, saltById(id));
      expect(o.observation, id).toBe('No gas evolved');
      expect(o.result, id).toBe('negative');
      expect(o.visual.ppt, id).toBeDefined();
    }
    const pbac = matchOutcome(dil, saltById('pbac2'));
    expect(pbac.observation).toBe(matchOutcome(dil, saltById('nh4ac')).observation);
    expect(pbac.candidates).toEqual(['CH3COO']);
    expect(pbac.visual.ppt).toBeDefined();
    for (const id of ['nh4cl', 'cuso4', 'mgac2', 'cacl2']) expect(matchOutcome(dil, saltById(id)).visual.ppt, id).toBeUndefined();
  });

  it('conc. H₂SO₄ tells Br⁻ from NO₃⁻ the NCERT way (starch paper / blue solution with Cu)', () => {
    const conc = step('anion', 'conc-h2so4');
    const br = matchOutcome(conc, saltById('nh4br'));
    const no3 = matchOutcome(conc, saltById('nh4no3'));
    expect(br.observation).toMatch(/starch paper yellow/);
    expect(br.visual.paper?.label).toBe('starch paper');
    expect(no3.observation).toMatch(/Cu turnings.*blue/);
  });

  it('the ester test confirms acetate and nothing else', () => {
    const ester = step('anion', 'ester');
    for (const salt of SALTS) {
      const o = matchOutcome(ester, salt);
      if (salt.anion === 'CH3COO') expect(o.confirms, salt.id).toBe('CH3COO');
      else expect(o.observation, salt.id).toBe('No fruity smell');
    }
    let s = solveUntil('mgac2', (st) => st.sectionIndex === 1 && st.candidates !== null && st.phase === 'reagent');
    expect(s.candidates).toEqual(['CH3COO']);
    s = reduce(s, { type: 'card', id: 'ester' });
    expect(s.rows.at(-1)!.correctObservation).toBe('Fruity smell (ethyl acetate)');
    s = reduce(s, { type: 'observation', text: s.rows.at(-1)!.correctObservation });
    s = reduce(s, { type: 'inference', text: s.rows.at(-1)!.correctInference });
    expect(s.found.anion).toBe('CH3COO');
    expect(s.sectionIndex).toBe(2);
  });

  it('the borax bead test runs for coloured salts only (NCERT: "employed only for coloured salts")', () => {
    const EXPECT: Record<string, string> = {
      cuso4: 'Bead green when hot, blue when cold',
      nicl2: 'Bead violet when hot, reddish-brown when cold',
      cocl2: 'Deep blue bead, hot and cold',
      mncl2: 'Light violet bead, hot and cold',
      fecl3: 'Bead yellowish-brown when hot, yellow when cold',
    };
    for (const salt of SALTS) {
      const prelim = solve(salt.id).rows.filter((r) => r.section === 'prelim');
      if (salt.colour === 'white') {
        expect(prelim.map((r) => r.stepId), salt.id).toEqual(['physical', 'flame']);
      } else {
        expect(prelim.map((r) => r.stepId), salt.id).toEqual(['physical', 'flame', 'borax']);
        const cat = salt.cation;
        const sample = Object.keys(EXPECT).find((id) => saltById(id).cation === cat)!;
        expect(prelim[2].correctObservation, salt.id).toBe(EXPECT[sample]);
        expect(prelim[2].visual.bead, salt.id).toBeDefined();
      }
    }
  });

  it('a borax bead on a white salt is a wasted step; on a coloured salt it still comes after the flame test', () => {
    let s = solveUntil('nh4cl', (st) => st.chainIndex === 1 && st.phase === 'reagent');
    s = reduce(s, { type: 'card', id: 'borax' });
    expect(s.strikes).toBe(1);
    expect(s.event).toMatchObject({ type: 'wrong-card', reason: 'not-needed', detail: 'The borax bead test is only for coloured salts' });
    s = reduce(s, { type: 'card', id: 'flame' });
    s = reduce(s, { type: 'observation', text: s.rows.at(-1)!.correctObservation });
    s = reduce(s, { type: 'inference', text: s.rows.at(-1)!.correctInference });
    expect(s.sectionIndex).toBe(1);

    let c = solveUntil('cuso4', (st) => st.chainIndex === 1 && st.phase === 'reagent');
    c = reduce(c, { type: 'card', id: 'borax' });
    expect(c.event).toMatchObject({ type: 'wrong-card', reason: 'order' });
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
