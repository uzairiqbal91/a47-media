'use client'

/** Label + value that becomes an input/textarea when `isEditing` is true. */
export function EditableField({
  label,
  value,
  isEditing,
  onChange,
  multiline = false,
  rows = 2,
  placeholder,
  small = false,
}: {
  label: string
  value: string
  isEditing: boolean
  onChange: (value: string) => void
  multiline?: boolean
  rows?: number
  placeholder?: string
  small?: boolean
}) {
  const labelClass = small
    ? 'font-semibold text-muted-foreground text-xs'
    : 'font-semibold text-muted-foreground text-sm'
  const inputClass =
    'w-full mt-1 px-2 py-1 border border-primary/30 rounded focus:outline-none focus:ring-1 focus:ring-primary text-sm font-[\'Montserrat\',sans-serif]'

  return (
    <div>
      <span className={labelClass}>{label}: </span>
      {isEditing ? (
        multiline ? (
          <textarea
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={inputClass}
            rows={rows}
            placeholder={placeholder}
          />
        ) : (
          <input
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={inputClass}
            placeholder={placeholder}
          />
        )
      ) : (
        <span className="text-foreground font-sans">{value}</span>
      )}
    </div>
  )
}
