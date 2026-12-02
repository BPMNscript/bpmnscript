/** A `var` declared anywhere is visible from every expression in the process. */

import { AstUtils, type AstNode } from 'langium';
import {
  isIoParameter,
  isLiteralString,
  isOnHandler,
  isStartEvent,
  isUserTask,
  isVarDecl,
  isVarRef,
  type FormField,
  type Process,
  type VarType,
} from './generated/ast.js';
import { caughtBindingsOf, settingsOf } from './paren-items.js';
import {
  FIELD_DIRECTION,
  FORM_PROPERTIES_WORD,
  FORM_PROPERTY_EXPRESSION_KEY,
  FORM_PROPERTY_UNTYPED,
  FORM_PROPERTY_VARIABLE_KEY,
  formPropertyVariableSource,
  formFieldVariableType,
  LOOP_VARIABLES,
  PROPERTY_DIRECTION,
  REQUEST_DIRECTION,
} from './vocabulary.js';

/** Their names are keys the engine writes elsewhere, never process variables. */
const KEY_DIRECTIONS: ReadonlySet<string> = new Set([
  FIELD_DIRECTION,
  PROPERTY_DIRECTION,
  REQUEST_DIRECTION,
]);

export interface VariableSymbol {
  name: string;
  type: VarType;
}

export type VariableTable = Map<string, VariableSymbol>;

/** Node and property so a rename finds the name's own leaf. */
export interface DeclaringSite {
  node: AstNode;
  property: string;
  name: string;
  type: VarType;
}

export interface VariableSymbolProvider {
  collect(process: Process): VariableTable;
  declaringSites(process: Process): DeclaringSite[];
}

interface RepeatSlots {
  cardinality?: unknown;
  collection?: unknown;
  element?: string;
}

/** `sequential` is `false` whether written or not, so only the count and collection tell. */
export function isRepeated(node: AstNode): node is AstNode & RepeatSlots {
  return (
    ('cardinality' in node && node.cardinality !== undefined) ||
    ('collection' in node && node.collection !== undefined)
  );
}

/**
 * A submitted form property is written to the variable `variable` names, else
 * through `expression`, which writes no variable of its own, else to the
 * variable named by its id.
 */
function formPropertySite(
  field: FormField,
): Omit<DeclaringSite, 'type'> | undefined {
  const settings = settingsOf(field.items);
  const variable = settings.find(
    (setting) => setting.key === FORM_PROPERTY_VARIABLE_KEY,
  )?.value;
  if (isVarRef(variable) && variable.accessors.length === 0) {
    return { node: variable, property: 'ref', name: variable.ref.$refText };
  }
  if (isLiteralString(variable)) {
    return { node: variable, property: 'value', name: variable.value };
  }
  const source = formPropertyVariableSource(
    variable !== undefined,
    settings.some((setting) => setting.key === FORM_PROPERTY_EXPRESSION_KEY),
  );
  return source === 'id'
    ? { node: field, property: 'id', name: field.id }
    : undefined;
}

export class DefaultVariableSymbolProvider implements VariableSymbolProvider {
  /**
   * In precedence order: `var`, form field, catch binding, then parameters and
   * repeat elements in source order.
   */
  declaringSites(process: Process): DeclaringSite[] {
    const declared: DeclaringSite[] = [];
    for (const decl of process.decls) {
      if (isVarDecl(decl)) {
        declared.push({
          node: decl,
          property: 'name',
          name: decl.name,
          type: decl.type,
        });
      }
    }
    const formFields: DeclaringSite[] = [];
    const catchBindings: DeclaringSite[] = [];
    const mapped: DeclaringSite[] = [];
    for (const node of AstUtils.streamAst(process)) {
      if (isStartEvent(node) || isUserTask(node)) {
        for (const form of node.forms) {
          for (const field of form.fields) {
            const isProperty = form.kind === FORM_PROPERTIES_WORD;
            const type =
              isProperty && field.type === FORM_PROPERTY_UNTYPED
                ? FORM_PROPERTY_UNTYPED
                : formFieldVariableType(field.type);
            if (type === undefined) continue;
            const site = isProperty
              ? formPropertySite(field)
              : { node: field, property: 'id', name: field.id };
            if (site !== undefined) formFields.push({ ...site, type });
          }
        }
      } else if (isOnHandler(node)) {
        for (const { variable, node: setting } of caughtBindingsOf(
          node.items,
        )) {
          if (variable === undefined) continue;
          catchBindings.push({
            node: setting.value,
            property: 'ref',
            name: variable,
            type: 'string',
          });
        }
      }
      if (isIoParameter(node)) {
        if (!KEY_DIRECTIONS.has(node.direction)) {
          mapped.push({ node, property: 'name', name: node.name, type: 'any' });
        }
      } else if (isRepeated(node) && node.element !== undefined) {
        mapped.push({
          node,
          property: 'element',
          name: node.element,
          type: 'any',
        });
      }
    }
    return [...declared, ...formFields, ...catchBindings, ...mapped];
  }

  collect(process: Process): VariableTable {
    const table: VariableTable = new Map();
    for (const site of this.declaringSites(process)) {
      if (!table.has(site.name)) {
        table.set(site.name, { name: site.name, type: site.type });
      }
    }
    // Seeded last so a declared name keeps its type; `for 3` sets them too, so
    // not read off the sites.
    if (AstUtils.streamAst(process).some(isRepeated)) {
      for (const name of LOOP_VARIABLES) {
        if (!table.has(name)) {
          table.set(name, { name, type: 'number' });
        }
      }
    }
    return table;
  }
}
