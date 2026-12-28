/**
 * Lightweight accessible React helpers for DSH plugins.
 *
 * Reuses the existing `.dsh-ui-field`, `.dsh-ui-label`, `.dsh-ui-hint`,
 * `.dsh-ui-error`, `.dsh-ui-banner`, `.dsh-ui-notice`, and `.dsh-ui-loading`
 * classes from `@klarkxy/dsh-plugin-kit/official-ui` so host theme tokens and
 * visual layout stay unchanged while WCAG 2.2 ARIA wiring is consistent.
 */
import { Children, Fragment, isValidElement, useId, type HTMLAttributes, type ReactNode } from 'react'

function cx(...parts: Array<string | undefined | null | false>): string | undefined {
  const joined = parts.filter(Boolean).join(' ')
  return joined.length > 0 ? joined : undefined
}

function hasRenderableContent(node: ReactNode): boolean {
  if (node === null || node === undefined || typeof node === 'boolean') return false
  if (typeof node === 'string') return node.trim().length > 0
  if (Array.isArray(node)) return node.some(hasRenderableContent)
  if (isValidElement<{ children?: ReactNode }>(node) && node.type === Fragment) {
    return hasRenderableContent(node.props.children)
  }
  return Children.count(node) > 0
}

function normalizeDescribedBy(
  values: string | readonly (string | undefined | null | false)[] | undefined,
): string[] {
  if (!values) return []
  if (typeof values === 'string') return values.trim() ? [values.trim()] : []
  const result: string[] = []
  for (const item of values) {
    if (typeof item === 'string' && item.trim()) result.push(item.trim())
  }
  return result
}

export interface UseFieldIdsOptions {
  /** Explicit base ID for the control; defaults to React `useId()`. */
  id?: string
  /** Whether a hint element using `hintId` is currently rendered. */
  hasHint?: boolean
  /** Whether an error element using `errorId` is currently rendered. */
  hasError?: boolean
  /** Additional element IDs to append to `aria-describedby`. */
  extraDescribedBy?: string | readonly (string | undefined | null | false)[]
  /** Include `aria-labelledby={labelId}` in `controlProps` (WCAG ARIA16). */
  labelledBy?: boolean
}

export interface FieldControlProps {
  id: string
  'aria-describedby'?: string
  'aria-invalid'?: true
  'aria-labelledby'?: string
}

export interface FieldIds {
  inputId: string
  labelId: string
  hintId: string
  errorId: string
  describedBy: string | undefined
  invalid: true | undefined
  controlProps: FieldControlProps
}

/**
 * Generates stable IDs for a form control and its label, hint, and error text,
 * composing `aria-describedby` (WCAG ARIA1) and `aria-invalid` (WCAG ARIA21).
 */
export function useFieldIds(options: UseFieldIdsOptions = {}): FieldIds {
  const generatedId = useId()
  const inputId = options.id?.trim() || generatedId
  const labelId = `${inputId}-label`
  const hintId = `${inputId}-hint`
  const errorId = `${inputId}-error`
  const hasHint = Boolean(options.hasHint)
  const hasError = Boolean(options.hasError)
  const describedByParts = [
    hasHint ? hintId : undefined,
    hasError ? errorId : undefined,
    ...normalizeDescribedBy(options.extraDescribedBy),
  ].filter((part): part is string => Boolean(part))
  const describedBy = describedByParts.length > 0 ? describedByParts.join(' ') : undefined
  const invalid: true | undefined = hasError ? true : undefined
  const controlProps: FieldControlProps = {
    id: inputId,
    ...(options.labelledBy ? { 'aria-labelledby': labelId } : {}),
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    ...(invalid ? { 'aria-invalid': true } : {}),
  }
  return { inputId, labelId, hintId, errorId, describedBy, invalid, controlProps }
}

export interface FormFieldRenderProps {
  id: string
  labelId: string
  hintId: string
  errorId: string
  describedBy: string | undefined
  invalid: true | undefined
  controlProps: FieldControlProps
}

export interface FormFieldProps {
  label: ReactNode
  /**
   * Use `'label'` (default, WCAG H44) to bind `<label htmlFor={id}>` to a
   * labelable control, or `'span'` (WCAG ARIA16) when binding via
   * `aria-labelledby`.
   */
  labelAs?: 'label' | 'span'
  /** Optional trailing content rendered alongside the label in `.dsh-ui-label-row`. */
  labelTrailing?: ReactNode
  hint?: ReactNode
  error?: ReactNode
  /**
   * Role on the error message element. Defaults to `'alert'` for submit-time
   * validation; pass `false` for live-typing validation to avoid firing
   * `role="alert"` on every keystroke.
   */
  errorRole?: 'alert' | 'status' | false
  id?: string
  className?: string
  testId?: string
  extraDescribedBy?: string | readonly (string | undefined | null | false)[]
  /**
   * Render function receiving generated IDs and `controlProps` so the control
   * is always wired to the rendered label, hint, and error elements.
   */
  children: (field: FormFieldRenderProps) => ReactNode
}

/**
 * Accessible `.dsh-ui-field` wrapper that binds a visible label, optional hint,
 * and optional validation error to its control.
 */
export function FormField(props: FormFieldProps): ReactNode {
  const {
    label,
    labelAs = 'label',
    labelTrailing,
    hint,
    error,
    errorRole = 'alert',
    id,
    className,
    testId,
    extraDescribedBy,
    children,
  } = props
  const hasHint = hasRenderableContent(hint)
  const hasError = hasRenderableContent(error)
  const hasLabelTrailing = hasRenderableContent(labelTrailing)
  const field = useFieldIds({
    id,
    hasHint,
    hasError,
    extraDescribedBy,
    labelledBy: labelAs === 'span',
  })
  const labelNode = labelAs === 'span'
    ? <span id={field.labelId} className="dsh-ui-label">{label}</span>
    : <label id={field.labelId} htmlFor={field.inputId} className="dsh-ui-label">{label}</label>
  const renderProps: FormFieldRenderProps = {
    id: field.inputId,
    labelId: field.labelId,
    hintId: field.hintId,
    errorId: field.errorId,
    describedBy: field.describedBy,
    invalid: field.invalid,
    controlProps: field.controlProps,
  }
  return (
    <div className={cx('dsh-ui-field', className)} data-testid={testId}>
      {hasLabelTrailing
        ? <div className="dsh-ui-label-row">{labelNode}{labelTrailing}</div>
        : labelNode}
      {children(renderProps)}
      {hasHint ? <p id={field.hintId} className="dsh-ui-hint">{hint}</p> : null}
      {hasError ? (
        <p id={field.errorId} className="dsh-ui-error" role={errorRole || undefined}>
          {error}
        </p>
      ) : null}
    </div>
  )
}

export type StatusBannerTone = 'warning' | 'info' | 'danger' | 'success' | 'loading'
export type StatusBannerNoticeTone = 'success' | 'danger'
export type StatusBannerVariant = 'banner' | 'notice' | 'loading' | 'unstyled'

interface StatusBannerBaseProps extends Omit<HTMLAttributes<HTMLElement>, 'title' | 'role'> {
  title?: ReactNode
  /**
   * Optional interactive actions (such as retry buttons) rendered as a sibling
   * outside `role="alert"` / `role="status"` so assistive technologies do not
   * nest interactive controls inside live regions (WCAG 2.2 SC 4.1.2, SC 4.1.3).
   */
  action?: ReactNode
  as?: 'div' | 'p'
  role?: 'status' | 'alert'
  className?: string
  children?: ReactNode
}

export type StatusBannerProps =
  | (StatusBannerBaseProps & {
      variant: 'notice'
      /** Inline `.dsh-ui-notice` only ships success and danger styles; defaults to `'success'`. */
      tone?: StatusBannerNoticeTone
    })
  | (StatusBannerBaseProps & {
      variant?: Exclude<StatusBannerVariant, 'notice'>
      tone?: StatusBannerTone
    })

function bannerClassName(tone: StatusBannerTone, variant: StatusBannerVariant): string | undefined {
  if (variant === 'unstyled') return undefined
  if (variant === 'loading') return 'dsh-ui-loading'
  if (variant === 'notice') return tone === 'danger' ? 'dsh-ui-notice dsh-ui-notice--error' : 'dsh-ui-notice'
  if (tone === 'info') return 'dsh-ui-banner dsh-ui-banner--info'
  if (tone === 'danger') return 'dsh-ui-banner dsh-ui-banner--danger'
  if (tone === 'success') return 'dsh-ui-banner dsh-ui-banner--success'
  return 'dsh-ui-banner'
}

/**
 * Accessible status/alert banner mapping `info`, `warning`, `success`, and
 * `loading` tones to `role="status"` (WCAG ARIA22) and `danger` to
 * `role="alert"` (WCAG ARIA19) without redundant `aria-live="assertive"`.
 */
export function StatusBanner(props: StatusBannerProps): ReactNode {
  const {
    tone: toneProp,
    variant: variantProp,
    title,
    action,
    as = 'div',
    role,
    className,
    children,
    ...rest
  } = props
  const variant: StatusBannerVariant = variantProp ?? (toneProp === 'loading' ? 'loading' : 'banner')
  const tone: StatusBannerTone = toneProp ?? (variant === 'notice' ? 'success' : 'warning')
  const resolvedRole = role ?? (tone === 'danger' ? 'alert' : 'status')
  const classes = cx(bannerClassName(tone, variant), className)
  const hasTitle = hasRenderableContent(title)
  const hasAction = hasRenderableContent(action)
  const content = (
    <>
      {hasTitle ? <strong className="dsh-ui-banner-title">{title}</strong> : null}
      {children}
    </>
  )
  if (hasAction) {
    const message = as === 'p'
      ? <p role={resolvedRole}>{content}</p>
      : <div role={resolvedRole}>{content}</div>
    return (
      <div {...rest} className={classes}>
        {message}
        <div className="dsh-ui-row-wrap">{action}</div>
      </div>
    )
  }
  if (as === 'p') {
    return <p {...rest} className={classes} role={resolvedRole}>{content}</p>
  }
  return <div {...rest} className={classes} role={resolvedRole}>{content}</div>
}

export type LiveRegionTone = 'status' | 'alert' | StatusBannerTone

export interface LiveRegionProps extends Omit<HTMLAttributes<HTMLElement>, 'role'> {
  tone?: LiveRegionTone
  as?: 'div' | 'p' | 'span'
  role?: 'status' | 'alert' | 'log'
  className?: string
  children?: ReactNode
}

/**
 * Persistent live region container. Keep this mounted in the DOM before text
 * updates occur so VoiceOver, NVDA, and JAWS reliably announce polite
 * `role="status"` changes.
 */
export function LiveRegion(props: LiveRegionProps): ReactNode {
  const {
    tone = 'status',
    as = 'div',
    role,
    className,
    children,
    ...rest
  } = props
  const resolvedRole = role ?? (tone === 'alert' || tone === 'danger' ? 'alert' : 'status')
  if (as === 'p') {
    return <p {...rest} className={className} role={resolvedRole}>{children}</p>
  }
  if (as === 'span') {
    return <span {...rest} className={className} role={resolvedRole}>{children}</span>
  }
  return <div {...rest} className={className} role={resolvedRole}>{children}</div>
}

interface ScrollRegionBaseProps extends Omit<HTMLAttributes<HTMLDivElement>, 'role' | 'tabIndex' | 'aria-label' | 'aria-labelledby'> {
  className?: string
  children?: ReactNode
}

export type ScrollRegionProps =
  | (ScrollRegionBaseProps & {
      /** Required accessible name for the scrollable region (WCAG 2.2 SC 2.1.1, Technique G202). */
      label: string
      'aria-labelledby'?: string
    })
  | (ScrollRegionBaseProps & {
      label?: undefined
      'aria-labelledby': string
    })

/**
 * Keyboard-focusable scroll container (`tabIndex={0}`, `role="region"`) for
 * horizontally overflowing tables and wide content so keyboard users can focus
 * and scroll with arrow keys (WCAG 2.2 SC 2.1.1, Technique G202).
 */
export function ScrollRegion(props: ScrollRegionProps): ReactNode {
  const {
    label,
    'aria-labelledby': labelledBy,
    className,
    children,
    ...rest
  } = props
  return (
    <div
      {...rest}
      role="region"
      tabIndex={0}
      aria-label={label}
      aria-labelledby={labelledBy}
      className={className}
    >
      {children}
    </div>
  )
}
