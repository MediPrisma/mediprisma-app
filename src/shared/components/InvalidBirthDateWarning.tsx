export function InvalidBirthDateWarning({ label }: { label: string }) {
  return (
    <span
      role="status"
      className="shrink-0 text-xs font-medium text-amber-700 dark:text-amber-300"
    >
      {label}
    </span>
  )
}
