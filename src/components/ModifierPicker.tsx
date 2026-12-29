import { h } from 'preact'
import type { ModifierSelection } from '../types'
import type { TFunction } from '../i18n'
import { optionCap as optionCapFor, setModifierQuantity, toggleModifier, type PickerGroup } from '../state/modifierSelection'
import { precio } from '../lib/precio'

// `PickerGroup` vive con las reglas de selección; se reexporta para que `import { PickerGroup } from './ModifierPicker'` siga valiendo.
export type { PickerGroup }

// Enteros sin centavos ($15); con centavos si no es entero ($12.50).
function formatPriceMXN(amount: number): string {
  return precio(amount) // diseño 18-nov: un solo formato (src/lib/precio.ts)
}

interface ModifierPickerProps {
  productId: string
  group: PickerGroup
  selections: ModifierSelection[]
  onChange: (next: ModifierSelection[]) => void
  t: TFunction
  /**
   * Tope de unidades por opción (la tienda: 20, `MAX_LINE_QUANTITY` del servidor). Con él, un grupo de varias SIN máximo
   * también deja pedir cantidad (p. ej. mínimo 2 con una sola opción). Sin él (reservas), igual que siempre.
   */
  maxPerOption?: number
}

export function ModifierPicker({ productId, group, selections, onChange, t, maxPerOption }: ModifierPickerProps) {
  const inputName = `avq-mg-${productId}-${group.id}`
  // Unidades que admite UNA opción: el máximo del grupo y, si se dio, el tope por opción. Sin ninguno: sin cantidad.
  const optionCap = optionCapFor(group, maxPerOption)

  const selectedFor = (modifierId: string) =>
    selections.find(s => s.productId === productId && s.modifierId === modifierId)

  // Las reglas viven en `state/modifierSelection`. Con el grupo lleno devuelve la MISMA lista: nada cambió, no se avisa. Tampoco cambia al
  // tocar la ya elegida de un grupo obligatorio de una sola. Devuelve si cambió.
  const toggle = (modifierId: string) => {
    if (group.required && !group.allowMultiple && selectedFor(modifierId)) return false
    const next = toggleModifier(selections, productId, group, modifierId)
    if (next !== selections) onChange(next)
    return next !== selections
  }

  const setQuantity = (modifierId: string, qty: number) =>
    onChange(setModifierQuantity(selections, productId, group, modifierId, qty, maxPerOption))

  const subtitle = group.required
    ? t('modifiers.required')
    : group.allowMultiple
      ? group.maxSelections
        ? t('modifiers.pickUpTo', { n: group.maxSelections })
        : t('modifiers.optional')
      : t('modifiers.pickOne')

  return (
    <fieldset
      style={{
        border: '1px solid var(--avq-border, #e8eaed)',
        borderRadius: '10px',
        padding: '12px 14px',
        margin: '0 0 12px 0',
      }}
    >
      <legend
        style={{
          padding: '0 6px',
          fontSize: '13px',
          color: 'var(--avq-muted-fg, #6b7280)',
          fontWeight: 600,
        }}
      >
        <span style={{ color: 'var(--avq-fg, #111827)' }}>{group.name}</span>
        <span style={{ marginLeft: '8px', fontWeight: 400 }}>· {subtitle}</span>
      </legend>
      {group.description && (
        <p style={{ margin: '6px 0 10px', fontSize: '13px', color: 'var(--avq-muted-fg, #6b7280)' }}>
          {group.description}
        </p>
      )}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '6px' }}>
        {group.modifiers.map(m => {
          const selected = selectedFor(m.id)
          const isQuantityVisible = group.allowMultiple && Number.isFinite(optionCap) && optionCap > 1 && !!selected
          return (
            <li key={m.id}>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  cursor: 'pointer',
                  padding: '8px 10px',
                  borderRadius: '8px',
                  background: selected ? 'var(--avq-muted, #f8f9fb)' : 'transparent',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <input
                    type={group.allowMultiple ? 'checkbox' : 'radio'}
                    name={inputName}
                    checked={!!selected}
                    // `click` y no `change`: tocar el radio ya elegido no dispara `change` y no había cómo quitarlo (como la tienda).
                    onClick={e => { if (!toggle(m.id)) e.preventDefault() }}
                  />
                  <span>{m.name}</span>
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  {m.price > 0 && (
                    <span style={{ fontWeight: 500 }}>+{formatPriceMXN(m.price)}</span>
                  )}
                  {isQuantityVisible && (
                    <input
                      type="number"
                      min={1}
                      max={optionCap}
                      value={selected?.quantity ?? 1}
                      onClick={(e: any) => e.stopPropagation()}
                      onInput={(e: any) => setQuantity(m.id, Number(e.currentTarget.value))}
                      style={{
                        width: '56px',
                        padding: '4px 6px',
                        border: '1px solid var(--avq-border, #e8eaed)',
                        borderRadius: '6px',
                        fontFamily: 'inherit',
                      }}
                    />
                  )}
                </span>
              </label>
            </li>
          )
        })}
      </ul>
    </fieldset>
  )
}
