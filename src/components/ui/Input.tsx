import { h } from 'preact'
import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { Icono } from './Icono'

interface InputProps {
  id?: string
  type?: string
  value?: string
  placeholder?: string
  onInput?: (e: Event) => void
  onChange?: (e: Event) => void
  required?: boolean
  min?: string | number
  max?: string | number
  rows?: number
  class?: string
  error?: string
  maxLength?: number
  autoComplete?: string
  inputMode?: 'text' | 'tel' | 'numeric' | 'decimal' | 'email'
}

const estiloDeCampo = (focused: boolean, error?: string) => ({
  height: 'var(--avq-campo-alto, 46px)', width: '100%', borderRadius: '12px', // `--avq-campo-alto`: como `--avq-btn-alto` del botón
  padding: '0 14px', fontSize: '15px',
  border: error
    ? '1.5px solid #ef4444'
    : focused
      ? '1.5px solid var(--avq-accent, #6366f1)'
      : '1.5px solid var(--avq-border, #e8eaed)',
  background: 'var(--avq-bg, #ffffff)',
  color: 'var(--avq-fg, #111827)',
  outline: 'none',
  transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
  boxShadow: focused && !error
    ? '0 0 0 3px color-mix(in srgb, var(--avq-accent, #6366f1) 10%, transparent)'
    : error
      ? '0 0 0 3px rgba(239, 68, 68, 0.08)'
      : 'none',
  boxSizing: 'border-box',
})

export function Input({ id, type = 'text', value, placeholder, onInput, onChange, required, min, max, class: cls, error, maxLength, autoComplete, inputMode }: InputProps) {
  const [focused, setFocused] = useState(false)

  return (
    <input
      inputMode={inputMode}
      id={id}
      type={type}
      value={value}
      placeholder={placeholder}
      onInput={onInput}
      onChange={onChange}
      required={required}
      min={min as any}
      max={max as any}
      maxLength={maxLength}
      autoComplete={autoComplete}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={estiloDeCampo(focused, error) as any}
      class={cls ?? ''}
    />
  )
}

/** `<select>` nativo con la cara de un campo: el teléfono abre su propia lista. 16 px: con menos, iOS acerca la página al tocarlo. */
export function Select({ id, value, onChange, children }: { id: string; value: number; onChange: (value: number) => void; children: ComponentChildren }) {
  const [focused, setFocused] = useState(false)

  return (
    <div style={{ position: 'relative' }}>
      <select
        id={id}
        value={value}
        onChange={e => onChange(Number(e.currentTarget.value))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{ ...estiloDeCampo(focused), appearance: 'none', paddingRight: '40px', fontSize: '16px', fontFamily: 'inherit', cursor: 'pointer' } as any}
      >
        {children}
      </select>
      <span style={{ position: 'absolute', top: '50%', right: '14px', display: 'flex', transform: 'translateY(-50%) rotate(90deg)', pointerEvents: 'none', color: 'var(--avq-muted-fg, #6b7280)' }}>
        <Icono nombre="siguiente" size={16} />
      </span>
    </div>
  )
}

export function Textarea({ id, value, placeholder, onInput, rows = 3, class: cls, error }: InputProps & { rows?: number }) {
  const [focused, setFocused] = useState(false)

  return (
    <textarea
      id={id}
      value={value}
      placeholder={placeholder}
      onInput={onInput}
      rows={rows}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={{
        width: '100%', borderRadius: '12px',
        padding: '12px 14px', fontSize: '15px',
        border: error
          ? '1.5px solid #ef4444'
          : focused
            ? '1.5px solid var(--avq-accent, #6366f1)'
            : '1.5px solid var(--avq-border, #e8eaed)',
        background: 'var(--avq-bg, #ffffff)',
        color: 'var(--avq-fg, #111827)',
        outline: 'none',
        transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
        boxShadow: focused && !error
          ? '0 0 0 3px color-mix(in srgb, var(--avq-accent, #6366f1) 10%, transparent)'
          : 'none',
        resize: 'vertical',
        fontFamily: 'inherit',
        boxSizing: 'border-box',
      } as any}
      class={cls ?? ''}
    />
  )
}
