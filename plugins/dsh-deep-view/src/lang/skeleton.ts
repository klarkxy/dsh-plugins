// Streaming placeholders for deepui-lang. A reference the lowering cannot
// resolve yet keeps its slot in a growing card as a client-only skeleton
// instead of disappearing, so the card does not jump when the definition
// arrives.
//
// Nothing here is part of the ViewNode protocol: a skeleton is a position in
// the already-validated view plus the shape it stands for, it never reaches
// checkShownView, a snapshot, an answer or a revision, and a final body
// produces none at all.
//
// The idea follows OpenUI Lang's placeholder for an unresolvable reference
// (packages/lang-core/src/parser/ast.ts's `Ph` node and materialize.ts, MIT);
// the code is new for this package.

/** The shapes a skeleton can take; `block` stands in for anything unknown. */
export type SkeletonShape = 'block' | 'metric' | 'rows' | 'chart'

/**
 * Where a skeleton belongs. `path` walks the layout `children` of the
 * validated view down to the parent node (the root is `[]`), and `index` is
 * the slot the skeleton holds in that parent as the renderer draws it: the
 * parent's resolved children and its skeletons together, in source order. The
 * resolved children keep their own indices, so `path` still addresses the
 * validated view.
 */
export type LangSkeleton = { path: readonly number[]; index: number; shape: SkeletonShape }

/**
 * The box each shape promises, in px: a skeleton keeps its slot at least this
 * tall, so the component that replaces it does not move the card. The widget
 * layer applies it inline and the stylesheet styles the rest, which keeps the
 * contract readable from the DOM.
 */
export const SKELETON_MIN_HEIGHT: Record<SkeletonShape, number> = {
  block: 44,
  metric: 80,
  rows: 96,
  chart: 160,
}

/** The bars each shape draws, as widths, so a shape reads as its component. */
export const SKELETON_BARS: Record<SkeletonShape, readonly string[]> = {
  block: ['62%', '38%'],
  metric: ['40%', '72%'],
  rows: ['100%', '100%', '100%'],
  chart: ['100%'],
}
