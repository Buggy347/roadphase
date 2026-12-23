import { describe, expect, it } from 'vitest';
import { titleCase } from '../src/ui/words';

describe('titleCase', () => {
  it('capitalizes words but not small ones or units', () => {
    expect(titleCase('0.7 miles, the northbound side')).toBe('0.7 miles, the Northbound Side');
    expect(titleCase('Rebuild inside lanes')).toBe('Rebuild Inside Lanes');
    expect(titleCase('270 more cones, a set of light towers and a line painting truck')).toBe('270 More Cones, a Set of Light Towers and a Line Painting Truck');
    expect(titleCase('road work ahead signs')).toBe('Road Work Ahead Signs');
    expect(titleCase('Night shift (9 pm to 5 am)')).toBe('Night Shift (9 pm to 5 am)');
    expect(titleCase('the work')).toBe('The Work');
  });
});
