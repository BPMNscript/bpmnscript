import { describe, expect, test } from 'vitest';
import { variableEventEntries } from '@bpmn-script/language';

describe('variableEventEntries', () => {
  // U+00A0 sits above U+0020, so the engine's trim keeps it; JavaScript's
  // trim() would strip it.
  const NBSP = '\u00A0';

  test.each<[string, string, string[]]>([
    ['entries are trimmed', 'create, update', ['create', 'update']],
    ['a trailing comma adds no entry', 'create,', ['create']],
    ['a leading comma adds an empty entry', ',create', ['', 'create']],
    [
      'a doubled comma adds an empty entry',
      'create,,update',
      ['create', '', 'update'],
    ],
    ['a blank text is one empty entry', ' ', ['']],
    ['the empty text has no entry', '', []],
    [
      'a comma inside braces after a dollar does not split',
      '${a,b}, update',
      ['${a,b}', 'update'],
    ],
    [
      'a dollar without a closing brace swallows the rest',
      '$create, update',
      ['$create, update'],
    ],
    ['a no-break space is not trimmed', `create${NBSP}`, [`create${NBSP}`]],
    ['case is kept and spaces are trimmed', ' Update ', ['Update']],
    ['duplicates are kept', 'create, create', ['create', 'create']],
  ])('%s', (_title, text, entries) => {
    expect(variableEventEntries(text)).toEqual(entries);
  });
});
