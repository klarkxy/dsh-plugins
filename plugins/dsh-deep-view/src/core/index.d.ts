import type { Formula, Scalar, ShownView, ViewBinding, ViewFailure, ViewNode } from '../contracts.ts'

export type ComponentCategory = 'layout' | 'container' | 'display' | 'input' | 'action' | 'answer'
export type ComponentDescriptor = {
  readonly category: ComponentCategory
  readonly dslName: string
  readonly dslParams: readonly string[]
  readonly props: readonly string[]
  readonly requiredProps: readonly string[]
  readonly autoId?: boolean
  readonly framed?: boolean
  readonly tabular?: boolean
  readonly skeleton?: 'metric' | 'rows' | 'chart'
}

export declare const COMPONENT_REGISTRY: Readonly<Record<string, ComponentDescriptor>>
export declare const CHART_KINDS: readonly string[]
export declare const COMPONENTS: readonly string[]
export declare const LAYOUT_TYPES: readonly string[]
export declare const CONTAINER_TYPES: ReadonlySet<string>
export declare const INPUT_TYPES: readonly string[]
export declare const INPUT_SET: ReadonlySet<string>
export declare const ACTION_TYPES: ReadonlySet<string>
export declare const ANSWER_TYPES: ReadonlySet<string>
export declare const TABULAR_TYPES: ReadonlySet<string>
export declare const FRAMED_TYPES: ReadonlySet<string>
export declare const NEEDS_AUTO_ID: ReadonlySet<string>
export declare const CANONICAL_TYPE: ReadonlyMap<string, string>
export declare const PROPS: Readonly<Record<string, readonly string[]>>
export declare const DSL_COMPONENTS: Readonly<Record<string, { readonly type: string; readonly params: readonly string[] }>>
export declare const REQUIRED_PROPS: Readonly<Record<string, readonly string[]>>
export declare const SKELETON_SHAPES: Readonly<Record<string, 'metric' | 'rows' | 'chart'>>
export declare const REMOVED_COMPONENT_TYPES: readonly string[]
export declare const REMOVED_CHART_KINDS: readonly string[]
export declare const REMOVED_COMPONENT_SET: ReadonlySet<string>
export declare const REMOVED_CHART_KIND_SET: ReadonlySet<string>
export declare function isInputNode(node: unknown): boolean

export declare const VIEW_BYTE_LIMIT: number
export declare const FORMULA_FUNCTIONS: readonly string[]
export declare const MATH_CONSTANTS: ReadonlyMap<string, number>
export declare function isName(value: unknown): value is string
export declare function show(value: unknown): string
export declare function asText(value: unknown): string
export declare function checkShownView(title: unknown, sent: unknown): ShownView | ViewFailure
export declare function normalizeView(value: unknown): unknown
export declare function validateView(view: unknown): { ok: true; interactive: boolean } | { ok: false; error: string }
export declare function viewBytes(title: unknown, view: unknown): number
export declare function viewBindings(view: ViewNode): ViewBinding[]
export declare function viewInputs(view: ViewNode): ViewNode[]
export declare function viewState(view: ViewNode): Record<string, Scalar>
export declare function inputDefault(node: ViewNode): unknown
export declare function mathDefaults(node: ViewNode): Record<string, [number, number]>
export declare function answersSummary(view: ViewNode, inputs: unknown): unknown
export declare function choiceValue(option: { label?: string; value?: Scalar } | undefined): Scalar | undefined
export declare function viewScope(view: ViewNode, values?: Record<string, unknown>): (name: string) => unknown
export declare function resolve(value: unknown, lookup: (name: string) => unknown, fallback?: unknown): unknown
export declare function isNodeVisible(node: unknown, lookup: (name: string) => unknown): boolean
export declare function validateViewAnswer(view: ViewNode, action: unknown, values: unknown): Record<string, unknown> & { error?: string }
export declare function viewSummary(view: ViewNode): string
export declare function inputsSummary(view: ViewNode, values: unknown): string
export declare function hasInputs(view: ViewNode): boolean
export declare function hasActions(view: ViewNode): boolean
export declare function isFormula(value: unknown): value is Formula
export type FormulaTree = { type: string; [key: string]: unknown }
export declare function compileFormula(source: unknown): { tree: FormulaTree; names: string[]; error?: undefined } | { error: string; tree?: undefined; names?: undefined }
export declare function createScope(inputs: Map<string, unknown>, lets: Map<string, FormulaTree>): (name: string) => unknown
export declare function evaluate(tree: FormulaTree, lookup: (name: string) => unknown): { value: unknown; error?: undefined } | { error: string; value?: undefined }
