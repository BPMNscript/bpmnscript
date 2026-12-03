// The BPMNscript grammar. A process body is a sequence of statements running
// top to bottom, so sequence flow is never written; gateways come from the
// structured statements and there is no `gateway` keyword.
//
// The AST property `name` is the cross-reference key, which is what lets
// `goto target=[Statement:Name]` resolve through Langium's default NameProvider;
// the BPMN label is the separate `label` setting.
//
// Reserved words are exactly this file's keywords (`reservedWordsOf` in
// `vocabulary.ts` reads them back out); a variable named like one is written
// with the quoted "${...}" raw-string fallback. The trigger kinds, catch-binding
// fields, timer particles, setting keys, parameter directions, the `enum` form
// type and listener events are soft: they lex as plain `ID` and are checked in
// position, so `var message: string` and `if (priority > 5)` stay legal. A
// statement-opening word cannot be soft, because after `start S` it would be
// swallowed as `start`'s trigger rather than opening its own statement.

grammar BpmnScript

entry Model:
    (processes+=Process)*;

// Declarations go into `decls`, the process's own listeners into `listeners`
// and statements into `body`, so the desugarer and the validator address them
// apart. The body is the process's member block, so its listeners take the
// `on` form a step's block uses, ahead of the first statement.
Process:
    'process' name=Name SettingsParens? '{'
        (decls+=ProcessDecl | listeners+=ProcessListener)*
        body+=Statement*
    '}';

// Only the two keyword events, which no handler trigger can be: with any word
// here, `on error { }` opening the body would parse as a listener with an empty
// block rather than as a handler with an empty body.
ProcessListener infers Listener:
    'on' event=('start' | 'end') ListenerTail;

ProcessDecl:
    VarDecl | CodeDecl;

// A name becomes an element id, which the engine and other tools key on, so
// any id has to be writable as it stands: one the plain `ID` cannot spell (a
// keyword, a dot, a trailing hyphen) is written in backticks. Both forms carry
// the bare text, so a plain name and the same text in backticks are one name
// to the linker and the validator.
Name returns string:
    ID | QUOTED_NAME;

// `VarType` is aligned with Operaton's variable types. In the process it
// declares a process variable, and the validator refuses parens there; in a
// member block it declares an engine property on the element, the parens
// holding the property's id and the settings that copy a value into it.
VarDecl:
    'var' name=Name ':' type=VarType SettingsParens?;

VarType returns string:
    'string' | 'number' | 'boolean' | 'date' | 'json' | 'any';

// Every concrete subtype that is a jump target exposes `name=Name`.
Statement:
      StartEvent | EndEvent
    | UserTask | ServiceTask | ScriptTask
    | GenericTask | SendTask | ReceiveTask | BusinessRuleTask
    | IfStatement | WhileStatement | DoWhileStatement
    | ParallelStatement | GotoStatement | SubProcess | CallActivity
    | OnHandler | ThrowStatement | EmitStatement | AwaitStatement
    | StopStatement;

// Ends the path where it stands and writes no element: the step before it has
// no outgoing flow, which the engine ends exactly as it ends a path at a none
// end event. A keyword with no name, so no `goto` can target it; `stop` is
// reserved like every statement-opening word.
StopStatement:
    {infer StopStatement} 'stop';

// Conditions on the outgoing flows of a step itself, with no gateway: the
// engine leaves an activity through every flow whose condition holds, so the
// branches are `parallel`'s (a condition, or `else` last, on a block). `then`
// is a keyword and not a soft word: as an `ID` it would sit in the follow set
// of every member block's closing brace, so the parser's recovery for a block
// left open would read the next word of the block as the start of routes, and
// completion after a head word such as `error` would stop finding its slot.
StepRoutes:
    word='then' '{' branches+=ParallelBranch+ '}';

fragment OptionalRoutes:
    (routes=StepRoutes)?;

// The process body is an implicit block with no braces, handled by `Process`.
// The head of a gateway's branch block holds the take listeners of the flow
// into it, so there `on take(...) { field f = "v" }` is a listener with a
// field: where both readings fit the same tokens, the parser takes the first
// loop. After a statement the same line is a handler. The lookahead would log
// both choices as ambiguities on every parse; the module keeps those two silent.
// Folding the head loop into the second would remove the first ambiguity but
// changes how an unfinished `on` there recovers, which completion reads.
Block:
    '{' listeners+=Listener* (statements+=Statement | listeners+=Listener | params+=IoParameter)* '}';

// The trigger clause is the one `on` and `await` use; only the process's own
// start carries one, and the validator rejects it elsewhere. `name=Name` is
// mandatory and first, so the second token decides: ID is the trigger, `(` the
// settings, `{` the member block. Every statement is keyword-led, so one can
// never be swallowed here.
StartEvent:
    'start' name=Name (trigger=ID)? SettingsParens? AttributeBlock?;

// Any trigger word parses here, so a kind belonging on `throw` earns a
// validator message rather than a parse error.
EndEvent:
    'end' name=Name (trigger=ID)? SettingsParens? AttributeBlock?;

UserTask:
    'user' name=Name RepeatClause? SettingsParens? AttributeBlock? OptionalRoutes;

// One shape for every execution form; the validator requires exactly one
// binding attribute.
ServiceTask:
    'service' name=Name RepeatClause? SettingsParens? AttributeBlock? OptionalRoutes;

GenericTask:
    'step' name=Name RepeatClause? SettingsParens? AttributeBlock? OptionalRoutes;

SendTask:
    'send' name=Name RepeatClause? SettingsParens? AttributeBlock? OptionalRoutes;

ReceiveTask:
    'receive' name=Name RepeatClause? SettingsParens? AttributeBlock? OptionalRoutes;

BusinessRuleTask:
    'decide' name=Name RepeatClause? SettingsParens? AttributeBlock? OptionalRoutes;

ScriptTask:
    'script' name=Name RepeatClause? SettingsParens? AttributeBlock? ScriptSource OptionalRoutes;

// The fence is one token; the language tag and the script text are split
// downstream. A fence followed by `from "<path>"` loads the script from that
// file. `from` is soft, checked by the validator, and costs no reserved word:
// the token after it decides, since a member line's second token is a name and
// never a string.
fragment ScriptSource:
    body=FENCED_SCRIPT (from=ID resource=(STRING | RAW_TEMPLATE))?;

// The member block holds what an element is built from; the settings it runs
// under go in the parens. Which members each kind takes is the validator's
// business, so one fragment serves them all. On a statement that also has a
// body the block comes first, and the two never collide: no statement starts
// with a plain identifier, so an identifier after the brace can only be a
// member, and an empty block is told from an empty body by the brace that
// follows it. A parameter and an error mapping, the two members opening with
// an identifier, are told apart at the third token. A variable mapping opens
// with the `in` or `out` keyword; it stands on a call and on a thrown signal,
// and a `var` line declares an engine property; the validator places both.
fragment AttributeBlock:
    '{' (forms+=FormBlock | params+=IoParameter | listeners+=Listener | errorMappings+=ErrorMapping | mappings+=VariableMapping | vars+=VarDecl)* '}';

// `error PaymentDeclined when <condition>`. Both words are soft: `when` is
// told from a parameter's `=` at the third token, so the line costs no
// reserved word.
ErrorMapping:
    trigger=ID code=[CodeDecl:Name] when=ID condition=Expr;

// `for each line in lines`, `for 3`, or both together with the count driving
// the runs. The four words are hard: the clause sits between a statement's
// name and its optional settings, a position nothing else occupies, so only a
// keyword can tell the parser a clause has started. `in` is already hard. The
// element is the name of an engine variable, so a word the plain `ID` cannot
// spell (`user`, `${invoice}`) goes in backticks.
fragment RepeatClause:
    'for' (
        cardinality=Expr ('each' (element=Name)? 'in' collection=Expr)?
      | 'each' (element=Name)? 'in' collection=Expr
    )
    (sequential?='sequentially')?
    ('until' '(' completion=Expr (',' completionItems+=ParenItem)* ')')?;

// A list on the owning element, so a second block is flaggable. The word
// after `form` is soft and picks the form's kind: none for `formData`,
// `properties` for `formProperty`; the validator refuses any other word.
FormBlock:
    'form' (kind=ID)? '{' fields+=FormField* '}';

// `id`, not `name=Name`, so a field and a `var` of the same id coexist instead
// of colliding in the symbol table. The block cannot be read as the next
// field, which opens with a name and `:`; its two member shapes are told apart at
// the third token (`=`). The id is the key the engine submits the value under,
// so one a plain `ID` cannot spell (a keyword, a space) goes in backticks.
FormField:
    id=Name ':' type=FormFieldType (label=STRING)? ('=' defaultValue=Expr)?
    SettingsParens?
    ('{' (values+=EnumValue | params+=IoParameter)* '}')?;

// Open beyond `VarType` because `enum` is not a `var` type and a soft word
// keeps `var enum: string` legal; the validator holds the word to
// `FORM_FIELD_TYPES`.
FormFieldType returns string:
    VarType | ID;

// One line per value an `enum` offers, in the order the engine keeps them
// (`FormTypes.parseFormPropertyType` fills a LinkedHashMap).
EnumValue:
    id=Name (label=STRING)?;

// A payload sits first and unkeyed, a setting carries `key: value`, and a flag
// is a bare word; `:` makes a setting, a flag word is a keyword no expression
// can start with, and anything else is a plain value. A payload may also be a
// fence, which the validator admits only as the script of `condition(...)`.
// At least one item: an element with no settings carries no parens, and
// requiring one keeps a stray word inside them a no-viable-alternative error,
// which reads as the reserved-word explanation rather than a missing `)`.
fragment SettingsParens:
    '(' items+=ParenItem (',' items+=ParenItem)* ')';

ParenItem:
      {infer Setting} key=ParenKey ':' value=Expr
    | {infer Flag} flag=FlagWord
    | {infer ParenValue} value=Expr
    | ScriptLiteral;

// `process` is listed because the `process` heading makes it a keyword token
// that never lexes as `ID`; without it, `call C(process: "x")` would fail at
// the `:`.
ParenKey returns string:
    ID | 'process';

// Each flag word is a keyword that never lexes as `ID`, so the words writable
// here are named rather than accepted by shape. Naming `alongside` alone would
// make the other two a parse error instead of a diagnostic saying which
// element they are not valid on.
FlagWord returns string:
    'alongside' | 'sequentially' | 'local';

// The name is a key the engine takes as any string, so a keyword or other
// text the plain form cannot spell goes in backticks. Not `Name`, so a missing
// name reports against this rule rather than a code declaration's.
IoParameter:
    direction=ID name=(ID | QUOTED_NAME) '=' value=IoValue;

// `[` and `{` predict a list and a map, since no expression starts with
// either, so `items[0]` on the right of a parameter is still an accessor.
IoValue:
    Expr | ListLiteral | MapLiteral | ScriptLiteral;

// A trailing comma is rejected.
ListLiteral:
    '[' (items+=IoValue (',' items+=IoValue)*)? ']';

MapLiteral:
    '{' (entries+=MapEntry (',' entries+=MapEntry)*)? '}';

MapEntry:
    key=MapKey ':' value=IoValue;

// The quoted form carries keys that are not identifier-shaped.
MapKey returns string:
    ID | STRING;

ScriptLiteral:
    ScriptSource;

// `on` at statement position catches a BPMN event; inside a member block it
// registers a lifecycle callback, `on <event>(class: "...")`, a `timeout` one
// also carrying a timer clause. A `take` callback belongs to a sequence flow:
// it stands in the member block of the element the flow leaves, or at the
// head of the branch block a gateway's flow enters. Its block holds parameters
// alone, so a callback nests neither a form nor another callback, and cannot
// be read as the next member: nothing else a member block holds starts with
// `{`. A bare `parallel` branch does, and the parser then takes the block for
// the listener's whenever it can be one.
Listener:
    'on' event=ListenerEvent ListenerTail;

fragment ListenerTail:
    (particle=ID time=(STRING | RAW_TEMPLATE))?
    SettingsParens?
    ScriptSource?
    ('{' params+=IoParameter* '}')?;

// `start` and `end` are keyword tokens that never lex as `ID`, so they are
// named here.
ListenerEvent returns string:
    ID | 'start' | 'end';

// A UEL expression, or a script Operaton runs in a script engine. A fence
// takes no operator, so a script is always the whole condition.
ConditionValue:
    Expr | ScriptLiteral;

// What follows a condition inside its own parentheses documents that
// condition, so the parentheses after them stay the gateway's. No expression
// holds a top-level comma, so the first one ends the condition.
fragment ConditionItems:
    (',' conditionItems+=ParenItem)*;

// One exclusive gateway per chain, so the parens after the condition hold the
// split's settings and, `join`-prefixed, the join's, and an `else if` head
// takes none. The member block before the then-block holds the gateways'
// listeners in the same split and `join` spelling; the validator places them.
// It is told from the then-block as a subprocess's is, by the brace that
// follows. `else fail` writes no default flow, so the engine stops the run
// when no condition holds; `fail` is soft, so `var fail: boolean` stays legal.
IfStatement:
    'if' '(' condition=ConditionValue ConditionItems ')' SettingsParens? AttributeBlock? then=Block
    (elseIfs+=ElseIf)*
    ('else' (elseBlock=Block | fail=ID))?;

ElseIf:
    'else' 'if' '(' condition=ConditionValue ConditionItems ')' body=Block;

// An XOR gateway and a back-edge, never standardLoopCharacteristics. One
// gateway, so neither the parens nor the member block before the body take a
// `join` spelling; the validator says so.
WhileStatement:
    'while' '(' condition=ConditionValue ConditionItems ')' SettingsParens? AttributeBlock? body=Block;

// The member block after `do` holds the loop gateway's listeners, as on a
// `while`.
DoWhileStatement:
    'do' AttributeBlock? body=Block 'while' '(' condition=ConditionValue ConditionItems ')' SettingsParens?;

// An AND fork and join, or an OR pair when any branch carries a condition.
// The parens after the keyword hold the fork's settings and, `join`-prefixed,
// the join's; a branch head takes none. Listener lines before the first branch
// belong to the fork, or with a `join`-prefixed event to the join, and the
// validator places them. A brace directly after a listener is read as that
// listener's parameter block whenever it can be one, so an empty or
// parameters-only bare first branch must follow a written `{}` on the last
// listener. A closing `else fail` is the OR fork's form of the `if` one.
ParallelStatement:
    'parallel' SettingsParens? '{' listeners+=Listener* branches+=ParallelBranch (branches+=ParallelBranch)+ ('else' fail=ID)? '}';

// A branch of a `parallel` statement, and of the routes on a step, where a
// condition guards the flow into the branch and `else` marks the one taken
// when no condition holds.
ParallelBranch:
    ('if' '(' condition=ConditionValue ConditionItems ')' | otherwise?='else')? body=Block;

GotoStatement:
    'goto' target=[Statement:Name];

// `attempt` is the same container marked as work that may be given up. It
// serializes to `bpmn:transaction`, the only tag under which Operaton accepts a
// `cancel` end or handler; `BpmnParse` gives that tag the same behavior class
// as an embedded sub-process, so the two heads share one rule and one node
// type.
SubProcess:
    (transactional?='attempt' | 'subprocess') name=Name RepeatClause? SettingsParens? AttributeBlock? body=Block OptionalRoutes;

// The member block is inline rather than `AttributeBlock`, which admits a
// `form` block and error mappings. `in`/`out` are keyword tokens while
// `input`/`output` lex as identifiers, so the two member kinds never collide.
CallActivity:
    'call' name=Name RepeatClause? SettingsParens? ('{' (mappings+=VariableMapping | params+=IoParameter | listeners+=Listener)* '}')? OptionalRoutes;

// The left side is the receiving name in the receiving scope; omitting
// `source` copies a variable under the same name and `all='*'` copies every
// variable. The `*` keyword reuses the multiplication token below. Both sides
// are variable keys the engine takes verbatim, so a name the plain `ID` cannot
// spell goes in backticks, as `in t = `a b`` does.
VariableMapping:
    direction=('in'|'out') (local?='local')? (all?='*' | target=Name ('=' source=Expr)?);

// A catch block for one event kind. Any payload parses with any trigger, and a
// catch binding, `error(X, code: c)`, is a setting carrying a bare name that
// nothing in the shape marks as a declaration; which shapes pair and which
// settings bind are the validator's job. The colon after an optional `host`
// decides at token 2 that the first word is a host rather than the trigger,
// before either reading of `on Pack error` has to be committed to. A name
// after the trigger, where `await` and `throw` take theirs, gives a handler
// with no host the id a boundary's host reference points at; a handler with a
// host is a boundary and takes none (the validator refuses it).
OnHandler:
    'on' (host=[Statement:Name] ':')? trigger=ID (name=Name)?
    SettingsParens? AttributeBlock? body=Block;

// `name` is the optional goto-target id, synthesized when omitted. `ID`
// predicts it and anything else ends the statement, since every statement is
// keyword-led and can never be swallowed as `name`.
ThrowStatement:
    'throw' trigger=ID (name=Name)? SettingsParens? AttributeBlock?;

EmitStatement:
    'emit' trigger=ID (name=Name)? SettingsParens? AttributeBlock?;

// Two shapes told apart by the token after the keyword: an `ID` is the trigger
// of the single catch, `(` or `{` opens the race. One rule for both, so the
// keyword commits the parser before the payload is read: with a rule apiece a
// mistyped payload leaves no viable alternative and the parser blames `await`,
// the token the author got right. The inferred node types stay separate, so
// each keeps its own validator entry and lowering. A `RaceBranch` is not a
// statement and carries no name, so nothing can `goto` one branch of a race;
// the parens before the block hold the gateway's settings and, `join`-prefixed,
// the join's, and listener lines before the first branch the same gateways'
// listeners. A branch opens with its trigger word, so a brace after a listener
// is always the listener's parameter block.
AwaitStatement:
    'await' (
        {infer IntermediateCatchEvent}
        trigger=ID (name=Name)? SettingsParens? AttributeBlock?
      | {infer RaceStatement}
        SettingsParens? '{' listeners+=Listener* branches+=RaceBranch (branches+=RaceBranch)+ '}'
    );

// A catch header plus a body, told apart as a subprocess tells them apart: no
// statement starts with a plain identifier.
RaceBranch:
    trigger=ID SettingsParens? AttributeBlock? body=Block;

// `error OUT_OF_STOCK(message: "Out of stock")` declares the name every code
// site refers to; the message is the one piece of event data usage cannot
// express, since two throws of a code share one root element. `kind` is soft,
// so `var error: string` and `on error` keep working; no statement can be
// swallowed here, since every statement opens with a hard keyword.
CodeDecl:
    kind=ID name=Name SettingsParens?;

// The expression sub-language, a JUEL native subset, as parser rules rather
// than a terminal: validation, hover and jump-to-definition all need a real
// AST. Binary operators use Langium's left-associative idiom
// `{infer X.left=current}`, so `a + b + c` builds a left-leaning tree. Each
// precedence level infers its own node type, so a consumer tells a comparison
// from an arithmetic expression by `$type`; all five share the
// `left`/`op`/`right` shape.

Expr:
    Ternary;

// With no `?` the node collapses to the inner expression rather than a wrapper.
Ternary infers Expr:
    LogicalOr ({infer Ternary.condition=current} '?' whenTrue=LogicalOr ':' whenFalse=LogicalOr)?;

LogicalOr infers Expr:
    LogicalAnd ({infer Logical.left=current} op='||' right=LogicalAnd)*;

LogicalAnd infers Expr:
    Equality ({infer Logical.left=current} op='&&' right=Equality)*;

Equality infers Expr:
    Relational ({infer Equality.left=current} op=('=='|'!=') right=Relational)*;

Relational infers Expr:
    Additive ({infer Relational.left=current} op=('<='|'>='|'<'|'>') right=Additive)*;

Additive infers Expr:
    Multiplicative ({infer Additive.left=current} op=('+'|'-') right=Multiplicative)*;

Multiplicative infers Expr:
    Unary ({infer Multiplicative.left=current} op=('*'|'/'|'%') right=Unary)*;

Unary infers Expr:
    {infer Unary} op=('!'|'-') operand=Unary | Primary;

Primary infers Expr:
      LiteralInt
    | LiteralDecimal
    | LiteralString
    | LiteralBool
    | LiteralNull
    | VarRef
    | Paren
    | RawExpr;

LiteralInt:
    value=INT;

LiteralDecimal:
    value=DECIMAL;

LiteralString:
    value=STRING;

LiteralBool:
    value=('true'|'false');

LiteralNull:
    value='null';

// A variable, `order.total`, and the bare word a code-carrying event names,
// `throw error(OUT_OF_STOCK)`, in one rule: `error(OUT_OF_STOCK)` and
// `condition(ready)` are the same tokens inside the same `SettingsParens`, and
// a cross-reference alternative in `ParenItem` makes Chevrotain report
// ambiguous alternatives and parse the condition as a reference. So every
// identifier in every expression is a reference, `BpmnScriptScopeProvider`
// resolves it only in a code position, to a declaration, and in a compensation
// target, `throw compensation(BookCar)`, to a step, and
// `BpmnScriptDocumentValidator` drops the link failure everywhere else.
type CodeOrStep = CodeDecl | Statement;

VarRef:
    ref=[CodeOrStep:Name] (accessors+=Accessor)*;

Accessor:
    '.' prop=ID | '[' index=Expr ']';

Paren:
    '(' inner=Expr ')';

// The escape hatch for expressions outside the JUEL subset and for variables
// colliding with a keyword, told from a LiteralString by content alone: a
// quoted string opening with `${` or `#{`, the two openers the engine
// evaluates. A string with an opener further in stays a LiteralString: the
// lexer cannot know the slot, so each slot reads such a string as text or as
// the composite template the engine would evaluate.
RawExpr:
    raw=RAW_TEMPLATE;

hidden terminal WS: /\s+/;

// A hyphen is allowed only between word characters (`invoice-approval`), never
// trailing.
terminal ID: /[_a-zA-Z]\w*(-\w+)*/;

// DECIMAL must be declared before INT so the lexer prefers the longer match for
// `1.5`; INT then handles whole numbers.
terminal DECIMAL returns number: /[0-9]+\.[0-9]+/;
// Text, not a number: JUEL reads an integer as a Long, which a `number`
// cannot hold exactly above 2^53.
terminal INT returns string: /[0-9]+/;

// One token, so code-like text such as `if (a) { }` inside the fence is never
// lexed as DSL. It opens with three or more backticks and closes at the first
// run of exactly as many, with no backtick on either side, so a longer fence
// encloses a shorter run and a shorter fence a longer one. The downstream
// split takes everything up to the first whitespace as the tag.
terminal FENCED_SCRIPT: /(`{3,})[a-zA-Z]+[\s\S]*?(?<!`)\1(?!`)/;

// Before STRING: the two regexes overlap on a body opening with `${` or `#{`,
// and declaration order is what makes that input a RawExpr.
terminal RAW_TEMPLATE: /"[$#]\{(\\.|[^"\\])*"|'[$#]\{(\\.|[^'\\])*'/;

terminal STRING: /"(\\.|[^"\\])*"|'(\\.|[^'\\])*'/;

// After FENCED_SCRIPT, and never empty, so a fence's opening backticks cannot
// lex as a name. A backslash takes the next character literally, which is how
// a backtick or a backslash gets in; a name never spans lines.
terminal QUOTED_NAME: /`(\\.|[^`\\\r\n])+`/;

hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;
