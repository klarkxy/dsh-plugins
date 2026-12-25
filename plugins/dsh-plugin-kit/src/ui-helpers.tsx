/**
 * Lightweight accessible React helpers for DSH plugins.
 *
 * Reuses the existing `.dsh-ui-field`, `.dsh-ui-label`, `.dsh-ui-hint`,
 * `.dsh-ui-error`, `.dsh-ui-banner`, `.dsh-ui-notice`, and `.dsh-ui-loading`
 * classes from `@klarkxy/dsh-plugin-kit/official-ui` so host theme tokens and
 * visual layout stay unchanged while WCAG 2.2 ARIA wiring is consistent.
 */
import { useId, type HTMLAttributes, type ReactNode } from 'react'

function cx(...parts: Array<string | undefined | null | false>): string | undefined {
  const joined = parts.filter(Boolean).join(' ')
  return joined.length > 0 ? joined : undefined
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
  const inputId = options.id ?? generatedId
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
  children: ReactNode | ((field: FormFieldRenderProps) => ReactNode)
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
  const hasHint = hint !== undefined && hint !== null && hint !== false && hint !== ''
  const hasError = error !== undefined && error !== null && error !== false && error !== ''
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
      {labelTrailing !== undefined && labelTrailing !== null && labelTrailing !== false
        ? <div className="dsh-ui-label-row">{labelNode}{labelTrailing}</div>
        : labelNode}
      {typeof children === 'function' ? children(renderProps) : children}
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
export type StatusBannerVariant = 'banner' | 'notice' | 'loading' | 'unstyled'

export interface StatusBannerProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  tone?: StatusBannerTone
  variant?: StatusBannerVariant
  title?: ReactNode
  as?: 'div' | 'p'
  role?: 'status' | 'alert'
  className?: string
  children?: ReactNode
}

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
    tone = 'warning',
    variant = tone === 'loading' ? 'loading' : 'banner',
    title,
    as = 'div',
    role,
    className,
    children,
    ...rest
  } = props
  const resolvedRole = role ?? (tone === 'danger' ? 'alert' : 'status')
  const classes = cx(bannerClassName(tone, variant), className)
  const content = (
    <>
      {title !== undefined && title !== null && title !== false
        ? <strong className="dsh-ui-banner-title">{title}</strong>
        : null}
      {children}
    </>
  )
  if (as === 'p') {
    return <p {...rest} className={classes} role={resolvedRole}>{content}</p>
  }
  return <div {...rest} className={classes} role={resolvedRole}>{content}</div>
}

export type LiveRegionTone = 'status' | 'alert' | StatusBannerTone

export interface LiveRegionProps extends HTMLAttributes<HTMLElement> {
  tone?: LiveRegionTone
  as?: 'div' | 'p' | 'span'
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
    className,
    children,
    ...rest
  } = props
  const role = tone === 'alert' || tone === 'danger' ? 'alert' : 'status'
  if (as === 'p') {
    return <p {...rest} className={className} role={role}>{children}</p>
  }
  if (as === 'span') {
    return <span {...rest} className={className} role={role}>{children}</span>
  }
  return <div {...rest} className={className} role={role}>{children}</div>
}
