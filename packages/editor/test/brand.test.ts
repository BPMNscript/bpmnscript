import { describe, expect, test } from 'vitest';
import { BPMNSCRIPT_LOCKUP_SVG, BPMNSCRIPT_MARK_SVG } from '../src/brand';

describe('brand', () => {
  test.each([
    ['the mark', BPMNSCRIPT_MARK_SVG],
    ['the lockup with the outlined wordmark', BPMNSCRIPT_LOCKUP_SVG],
  ])(
    '%s is one accessible SVG drawn only in currentColor, so it takes the colour of its container',
    (_title, svg) => {
      expect(svg).toMatch(
        /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="[\d. ]+"[^>]* role="img" aria-label="BPMNscript">/,
      );
      expect(svg.match(/<svg\b/g)).toHaveLength(1);
      expect(svg.endsWith('</svg>')).toBe(true);
      const colours = new Set(
        [...svg.matchAll(/\b(?:fill|stroke|color|stop-color)="([^"]*)"/g)].map(
          (m) => m[1],
        ),
      );
      expect([...colours].sort()).toEqual(['currentColor', 'none']);
      expect(svg).not.toMatch(/<text|<style|style=|#[0-9a-f]{3}/i);
    },
  );
});
