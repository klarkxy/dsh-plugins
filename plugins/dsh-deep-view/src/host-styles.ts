// Host surface: the complete stylesheet a host needs to render WidgetCard /
// WidgetView outside the plugin's client runtime. This is the exact composition
// the client plugin injects, exported as a plain string with no DOM or Cordis
// access at import time.
import { officialUiCss } from '@klarkxy/dsh-plugin-kit/official-ui'
import { themeStyles } from './theme-styles.ts'
import { viewStyles } from './styles.ts'
import { mathStyles } from './math-styles.ts'
import { richStyles } from './rich-styles.ts'

export const deepViewStyles: string = officialUiCss(['dvui-root']) + themeStyles + viewStyles + mathStyles + richStyles
