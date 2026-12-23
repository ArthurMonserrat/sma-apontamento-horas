import { useState } from 'react'
import { formatTime24h } from '../../shared/lib/time'
import { maskTimeInput } from './timeEntryTimeInput'

type TimeInput24hProps = {
  id: string
  name: string
  label: string
  value: string
  onChange: (value: string) => void
  required?: boolean
  invalid?: boolean
  describedBy?: string
  className?: string
}

const SUGGESTED_TIMES = Array.from({ length: 48 }, (_, index) => {
  const minutes = index * 30
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
})

export function TimeInput24h({ id, name, label, value, onChange, required = false, invalid = false, describedBy, className = '' }: TimeInput24hProps) {
  const [isOpen, setIsOpen] = useState(false)
  const optionsId = `${id}-suggestions`
  const formattedValue = formatTime24h(value)
  const displayValue = formattedValue === 'Horário inválido' ? value : formattedValue

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') setIsOpen(false)
    if (event.key === 'ArrowDown') setIsOpen(true)
  }

  return (
    <div className="relative">
      <div className="relative">
        <input
          id={id}
          name={name}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={5}
          pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]"
          placeholder="HH:MM"
          required={required}
          value={displayValue}
          onChange={(event) => onChange(maskTimeInput(event.target.value))}
          onKeyDown={handleKeyDown}
          aria-label={label}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          className={`${className} pr-12`}
        />
        <button
          type="button"
          aria-label={`Mostrar horários para ${label.toLocaleLowerCase('pt-BR')}`}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-controls={optionsId}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setIsOpen((current) => !current)}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 ui-text-subtle hover:bg-[var(--color-surface-subtle)]"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="12" cy="12" r="8" />
            <path d="M12 7v5l3 2" />
          </svg>
        </button>
      </div>
      <div id={optionsId} role="listbox" aria-label={`Horários sugeridos para ${label.toLocaleLowerCase('pt-BR')}`} hidden={!isOpen} className="absolute z-30 mt-2 grid max-h-48 w-full grid-cols-4 gap-1 overflow-y-auto rounded-xl border ui-border ui-surface p-2 shadow-lg sm:grid-cols-6">
        {SUGGESTED_TIMES.map((time) => (
          <button
            key={time}
            type="button"
            role="option"
            aria-selected={value === time}
            onClick={() => { onChange(time); setIsOpen(false) }}
            className="rounded-lg px-2 py-1.5 text-center text-sm ui-text hover:bg-[var(--color-surface-subtle)]"
          >
            {time}
          </button>
        ))}
      </div>
    </div>
  )
}
