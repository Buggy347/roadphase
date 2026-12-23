const SMALL = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'per', 'with', 'near']);
const UNITS = new Set(['mile', 'miles', 'ft', 'mph', 'hour', 'hours', 'am', 'pm']);

/** "Replace guardrail near the ridge" to "Replace Guardrail near the Ridge". Units after a number stay small: "0.7 miles". */
export function titleCase(text: string): string {
  return text
    .split(' ')
    .map((word, i, all) => {
      if (UNITS.has(word.replace(/\W/g, '')) && /^\(?[\d.,]+$/.test(all[i - 1] ?? '')) return word;
      const starts = i === 0 || i === all.length - 1 || all[i - 1].endsWith(':');
      return SMALL.has(word) && !starts ? word : word.replace(/^[a-z]/, (c) => c.toUpperCase()).replace(/-([a-z])/g, (_, c: string) => `-${c.toUpperCase()}`);
    })
    .join(' ');
}
