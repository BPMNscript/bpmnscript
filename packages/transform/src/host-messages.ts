/**
 * User-facing messages for unconvertible files, shared by CLI and VS Code, so
 * they carry no host wording.
 */

import { diagnosticText } from '@bpmn-script/language';

// `moddle-xml`'s message for a root of no registered type; it never says what it found.
const WRONG_ROOT_MESSAGE = 'failed to parse document as <bpmn:Definitions>';
const BPMN_NAMESPACE = 'http://www.omg.org/spec/BPMN/20100524/MODEL';

// Comments and processing instructions, whose text can hold a tag. A DOCTYPE
// never gets here: the importer refuses it before parsing.
const PROLOG_MARKUP = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g;

export const EMPTY_INPUT_MESSAGE = 'the file is empty';

export const NO_PROCESS_MESSAGE = 'the file has no process';

/**
 * The parse failure of a document whose root is not `bpmn:definitions`: the
 * root it has, or the namespace its `definitions` root is in.
 */
export function wrongRootMessage(document: string): string {
  const xml = document.replace(PROLOG_MARKUP, '');
  const tag = /<([\w:]+)/.exec(xml)?.[1];
  if (tag === undefined) return WRONG_ROOT_MESSAGE;
  // Not one regex: a greedy `[^>]*` lands on the root's last xmlns, not the
  // one for its own prefix.
  const colon = tag.indexOf(':');
  const decl = colon === -1 ? 'xmlns' : `xmlns:${tag.slice(0, colon)}`;
  const uri = new RegExp(`<${tag}[^>]*?\\s${decl}="([^"]+)"`).exec(xml)?.[1];
  const foreign =
    tag.slice(colon + 1) === 'definitions' && uri !== BPMN_NAMESPACE;
  return foreign && uri !== undefined
    ? diagnosticText(
        `the root '<${tag}>' is in namespace '${uri}'`,
        `help: use the namespace '${BPMN_NAMESPACE}'`,
      )
    : `the root '<${tag}>' is not '<bpmn:definitions>'`;
}

function printablePreview(text: string): string {
  return text.slice(0, 200).replace(/\p{C}/gu, '').slice(0, 40);
}

const HEADLINE_LIMIT = 100;

/** `saxen` quotes the whole unparsed remainder, megabytes and control characters included. */
export function readableParseError(message: string, xml: string): string {
  const firstLine = message.split('\n')[0].replace(/\p{C}/gu, '');
  if (firstLine === WRONG_ROOT_MESSAGE) return wrongRootMessage(xml);
  return firstLine.length > HEADLINE_LIMIT
    ? firstLine.slice(0, HEADLINE_LIMIT - 3) + '...'
    : firstLine;
}

export function xmlInputProblem(xml: string): string | undefined {
  // `trim` strips a leading BOM (U+FEFF is ECMA-262 WhiteSpace).
  if (xml.trim() === '') return EMPTY_INPUT_MESSAGE;
  if (!xml.trimStart().startsWith('<')) {
    return `not an XML document (starts with '${printablePreview(xml.trimStart())}')`;
  }
  return undefined;
}
