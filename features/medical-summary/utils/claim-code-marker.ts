/** A row label and the marker it carries, apart: the card shows the marker as a
 *  note under the name, not as part of the name. */
export function splitClaimCodeMarker(label: string): { name: string; note?: string } {
  const marker = /\s*[（(]\s*((?:claim code only|僅申報碼)[^）)]*)[）)]/i.exec(label)
  if (!marker) return { name: label }
  return { name: (label.slice(0, marker.index) + label.slice(marker.index + marker[0].length)).trim(), note: marker[1].trim() }
}
