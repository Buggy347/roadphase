import { describe, expect, it } from 'vitest';
import { FREE_KINDS, freeLevel, freeLevelId, freeUrl, kindOf, randomLevelId, rememberFreeLevel, versionFor, versionWords, versionsOf } from '../src/game/freePlay';
import { JOB_KINDS } from '../src/levels/careerLevels';
import { VARIANTS } from '../src/levels/jobs';
import { level01 } from '../src/levels/level01';
import { memoryStore } from '../src/platform/storage';

const idFor = (query: string, storage = memoryStore()): string => freeLevelId(new URLSearchParams(query), storage);

describe('picking a job in free play', () => {
  it('offers level 1 and every kind of job, with all its versions', () => {
    expect(FREE_KINDS.map((k) => k.id)).toEqual(['level01', ...JOB_KINDS]);
    expect(versionsOf('level01')).toEqual([]);
    expect(JOB_KINDS.flatMap((k) => versionsOf(k))).toHaveLength(VARIANTS.length);
  });

  it('tells the versions of a kind apart in words', () => {
    for (const kind of JOB_KINDS) {
      const words = versionsOf(kind).map((v) => versionWords(v.spec));
      for (const w of words) expect(w).toMatch(/vehicles an hour, \d\d mph$/);
      expect(new Set(words).size, kind).toBeGreaterThan(words.length * 0.8);
    }
  });

  it('opens the level the address names, and level 1 when it names none or one that does not exist', () => {
    const v = VARIANTS[3];
    expect(idFor(`free=1&level=${v.id}`)).toBe(v.id);
    expect(idFor(`level=${v.id}`)).toBe(v.id);
    expect(idFor('free=1')).toBe('level01');
    expect(idFor('free=1&level=nonsense')).toBe('level01');
    expect(freeLevel('level01')).toBe(level01);
    expect(freeLevel(v.id).id).toBe(v.id);
    expect(freeLevel(v.id).workItems.length).toBeGreaterThan(0);
    expect(freeUrl(v.id, '/')).toBe(`/?free=1&level=${v.id}`);
  });

  it('picks a random job: any version, never the one you are on', () => {
    const reach = (current: string): Set<string> => new Set(VARIANTS.map((_, i) => randomLevelId(current, () => i / VARIANTS.length)));
    expect(reach(VARIANTS[7].id).has(VARIANTS[7].id)).toBe(false);
    expect(reach(VARIANTS[7].id).size).toBe(VARIANTS.length - 1);
    expect(reach('level01').size).toBe(VARIANTS.length);
    expect(randomLevelId('level01', () => 0.999999)).toBe(VARIANTS[VARIANTS.length - 1].id);
  });

  it('comes back to the last level, and to the last version of each kind', () => {
    const storage = memoryStore();
    const [pipes, guardrail] = [versionsOf('pipes')[4], versionsOf('guardrail')[2]];
    expect(versionFor('pipes', storage)).toBe(versionsOf('pipes')[0].id);
    rememberFreeLevel(pipes.id, storage);
    rememberFreeLevel(guardrail.id, storage);
    expect(idFor('free=1', storage)).toBe(guardrail.id);
    expect(versionFor('pipes', storage)).toBe(pipes.id);
    expect(kindOf(pipes.id)).toBe('pipes');
    expect(versionFor('level01', storage)).toBe('level01');
    // Naming a level wins, and the example plan and older links are still for level 1.
    expect(idFor('free=1&level=level01', storage)).toBe('level01');
    expect(idFor('tool=pave&example=1&play=1', storage)).toBe('level01');
    expect(idFor('free=1&example=1', storage)).toBe('level01');
    expect(idFor('tool=pave', storage)).toBe('level01');
    // A version that is no longer in the game is forgotten.
    storage.set('free:level', 'pipes-9999');
    storage.set('free:level:pipes', 'pipes-9999');
    expect(idFor('free=1', storage)).toBe('level01');
    expect(versionFor('pipes', storage)).toBe(versionsOf('pipes')[0].id);
  });
});
