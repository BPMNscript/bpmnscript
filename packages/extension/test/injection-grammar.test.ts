// The begin/end patterns run through JS RegExp instead of a TextMate engine,
// which holds only while they stick to constructs JS and Oniguruma agree on
// (literal backticks, alternation, \s, $, character classes, the lookahead
// (?=...), the lookbehind (?<!...), a back-reference from end to begin and the
// inline case-insensitive group (?i:...)). JS RegExp accepts
// (?i:...) from Node 23 on, so this file needs Node 23 or later.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCRIPT_FORMAT_ALIASES } from '@bpmn-script/language';

const EMBEDDED_SCOPE_BY_FORMAT: Readonly<Record<string, string>> = {
  javascript: 'source.js',
  python: 'source.python',
  ruby: 'source.ruby',
  groovy: 'source.groovy',
};

// VS Code ships no grammar for these.
const NO_INSTALLED_GRAMMAR = new Set(['feel', 'freemarker', 'juel']);

const EXTENSION_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);

const injection = JSON.parse(
  readFileSync(
    path.join(
      EXTENSION_DIR,
      'injection',
      'bpmn-script.injection.tmLanguage.json',
    ),
    'utf8',
  ),
);

const pkg = JSON.parse(
  readFileSync(path.join(EXTENSION_DIR, 'package.json'), 'utf8'),
);

function orderedBlocks(): Array<{ name: string; rule: any }> {
  return injection.patterns.map((p: { include: string }) => {
    const name = p.include.replace(/^#/, '');
    return { name, rule: injection.repository[name] };
  });
}

// Models TextMate first-match-wins over the ordered pattern list.
function matchFence(line: string): { name: string; rule: any } | undefined {
  return orderedBlocks().find(({ rule }) => new RegExp(rule.begin).test(line));
}

// TextMate fills a back-reference in an end pattern with the text the begin
// pattern captured, here a run of backticks, which needs no escaping. Global,
// so a search can start mid-line and a lookbehind still sees the character
// before.
const endPattern = (rule: any, opening: string): RegExp =>
  new RegExp(rule.end.replaceAll('\\1', opening), 'g');

// One-line tokenization by the same first-match model: the text between the
// opening tag and the next closing fence is the embedded region, the rest is
// left to the DSL grammar.
function tokenizeLine(line: string) {
  const block = matchFence(line);
  if (!block) return undefined;
  const begin = new RegExp(block.rule.begin).exec(line)!;
  const afterBegin = begin.index + begin[0].length;
  const end = endPattern(block.rule, begin[1]!);
  end.lastIndex = afterBegin;
  const closing = end.exec(line);
  return {
    name: block.name,
    scope: block.rule.contentName as string | undefined,
    before: line.slice(0, begin.index),
    tag: begin[2],
    embedded: closing ? line.slice(afterBegin, closing.index) : undefined,
    after: closing ? line.slice(closing.index + closing[0].length) : undefined,
  };
}

describe('fenced-script injection grammar', () => {
  it.each([
    ['groovy', 'groovy', 'meta.embedded.block.groovy'],
    ['JavaScript', 'javascript', 'meta.embedded.block.javascript'],
    ['PY', 'python', 'meta.embedded.block.python'],
    ['kotlin', 'plain', undefined],
  ])(
    'an inline %s fence in a condition head embeds its code and leaves the rest to the DSL',
    (tag, block, scope) => {
      expect(tokenizeLine('if (```' + tag + ' a > 1```) {')).toEqual({
        name: block + '-block',
        scope,
        before: 'if (',
        tag,
        embedded: ' a > 1',
        after: ') {',
      });
    },
  );

  it.each([
    [
      'a three-backtick fence runs past a four-run',
      'x = ```groovy a````b``` + 1',
      ' a````b',
    ],
    [
      'a four-backtick fence encloses a three-run',
      'x = ````groovy a```b```` + 1',
      ' a```b',
    ],
    [
      'a five-backtick fence encloses three- and four-runs',
      'x = `````groovy ```a```` ````` + 1',
      ' ```a```` ',
    ],
  ])('%s and closes on a run of its own length', (_title, line, embedded) => {
    expect(tokenizeLine(line)).toEqual({
      name: 'groovy-block',
      scope: 'meta.embedded.block.groovy',
      before: 'x = ',
      tag: 'groovy',
      embedded,
      after: ' + 1',
    });
  });

  it('a block fence opens at the end of its line and runs to the closing fence', () => {
    expect(tokenizeLine('if (```groovy')).toEqual({
      name: 'groovy-block',
      scope: 'meta.embedded.block.groovy',
      before: 'if (',
      tag: 'groovy',
      embedded: undefined,
      after: undefined,
    });
  });

  it('each language block lists exactly the tags highlighted as its language', () => {
    const tagsByBlock = Object.fromEntries(
      orderedBlocks()
        .filter(({ rule }) => rule.contentName)
        .map(({ name, rule }) => [
          name,
          /\(\?i:([^)]*)\)/.exec(rule.begin)![1].split('|').sort(),
        ]),
    );
    const expected: Record<string, string[]> = {};
    for (const [tag, format] of Object.entries(SCRIPT_FORMAT_ALIASES)) {
      if (NO_INSTALLED_GRAMMAR.has(tag)) continue;
      (expected[`${format}-block`] ??= []).push(tag);
    }
    for (const tags of Object.values(expected)) tags.sort();
    expect(tagsByBlock).toEqual(expected);
  });

  it('is registered against source.bpmn-script at a path build:prepare copies it to', () => {
    expect(injection.injectionSelector).toBe(
      'L:source.bpmn-script -comment -string',
    );

    const entry = pkg.contributes.grammars.find(
      (g: { scopeName: string }) => g.scopeName === injection.scopeName,
    );
    expect(entry).toBeDefined();
    expect(entry.injectTo).toEqual(['source.bpmn-script']);
    expect(pkg.scripts['build:prepare']).toContain(
      `fs.cpSync('injection/bpmn-script.injection.tmLanguage.json', '${entry.path}')`,
    );
    expect(() =>
      readFileSync(path.join(EXTENSION_DIR, entry.path)),
    ).not.toThrow();
  });

  // Driven off the alias table, so a new alias fails here until it is either
  // routed by the grammar or declared as having no installed grammar.
  it('every alias tag routes to its embedded scope or is a declared miss, and unknown tags fall back to a plain block', () => {
    for (const tag of [
      ...Object.keys(SCRIPT_FORMAT_ALIASES),
      'kotlin',
      'sql',
      'http://www.java.com/java',
    ]) {
      const match = matchFence('script demo ```' + tag);
      expect(match, tag).toBeDefined();
      const format = SCRIPT_FORMAT_ALIASES[tag];
      if (format === undefined || NO_INSTALLED_GRAMMAR.has(tag)) {
        expect(
          [match!.name, match!.rule.contentName, match!.rule.patterns],
          tag,
        ).toEqual(['plain-block', undefined, undefined]);
        continue;
      }
      const embedded = EMBEDDED_SCOPE_BY_FORMAT[format];
      expect(
        embedded,
        `tag '${tag}' is highlighted as '${format}': give it an injection block and an EMBEDDED_SCOPE_BY_FORMAT entry, or add the tag to NO_INSTALLED_GRAMMAR`,
      ).toBeDefined();
      expect(match!.rule.contentName, tag).toBe(
        `meta.embedded.block.${format}`,
      );
      expect(match!.rule.patterns, tag).toEqual([{ include: embedded }]);
    }
  });

  it('a bare closing fence starts no block and matches an end pattern', () => {
    expect(matchFence('```')).toBeUndefined();
    for (const { rule } of orderedBlocks()) {
      expect(endPattern(rule, '```').test('```')).toBe(true);
    }
  });
});
