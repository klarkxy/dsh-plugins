/**
 * Stands in for elkjs inside the published client module.
 *
 * Mermaid registers its ELK layout behind a lazy loader, so this module is only
 * reached when a diagram actually asks for that layout; every other diagram is
 * unaffected. elkjs is licensed EPL-2.0 OR GPL-3.0-or-later and this package
 * does not ship it (see the flow-layout decision in #84), so the client build
 * resolves the import here instead. A diagram that asks for an ELK layout then
 * reports a readable error inside its own card rather than failing the card.
 */
function ELK(): never {
  throw new Error('The ELK layout is not available in Deep View; remove the layout option to use the default layout.')
}

export default ELK
