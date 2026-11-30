// The NHI drug terminology snapshot's rows in IndexedDB, keyed by drug code (#685).
//
// A chart uses a few dozen of the snapshot's 45,000 rows. Reading those from
// here lets an import skip the 12 MB snapshot module, which every import
// worker otherwise loads again. One readwrite transaction replaces the whole
// store and writes the snapshot id last, so a reader sees either one complete
// snapshot or none.
import type { NhiDrugSnapshotIndexedRow } from '@mediprisma/clinical-data/enrichment-rows'

const DATABASE = 'mediprisma-nhi-drug-terminology'
const ROWS = 'rows'
const META = 'meta'
const SNAPSHOT_KEY = 'snapshotId'

type SnapshotRows = {
  manifest: { snapshotId: string }
  rows: readonly NhiDrugSnapshotIndexedRow['row'][]
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(ROWS)
      request.result.createObjectStore(META)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('NHI drug terminology store is blocked'))
  })
}

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** The snapshot whose rows are stored complete, or null: nothing stored, or no IndexedDB. */
export async function storedNhiDrugTerminologySnapshotId(): Promise<string | null> {
  if (typeof indexedDB === 'undefined') return null
  try {
    const database = await open()
    try {
      const id = await settled(database.transaction(META).objectStore(META).get(SNAPSHOT_KEY))
      return typeof id === 'string' ? id : null
    } finally {
      database.close()
    }
  } catch {
    return null
  }
}

/**
 * Every stored row of the given codes. Throws when the store does not hold
 * `snapshotId` complete at the moment of reading, so a caller never mixes rows
 * of two snapshots or takes a missing store for "code not found".
 */
export async function loadNhiDrugTerminologyRows(
  snapshotId: string,
  nhiDrugCodes: readonly string[],
): Promise<NhiDrugSnapshotIndexedRow[]> {
  const database = await open()
  try {
    const transaction = database.transaction([META, ROWS])
    const [storedId, ...rowsByCode] = await Promise.all([
      settled(transaction.objectStore(META).get(SNAPSHOT_KEY)),
      ...nhiDrugCodes.map((code) =>
        settled<NhiDrugSnapshotIndexedRow[] | undefined>(transaction.objectStore(ROWS).get(code))),
    ])
    if (storedId !== snapshotId) throw new Error('NHI drug terminology store holds another snapshot')
    return rowsByCode.flatMap((rows) => rows ?? [])
  } finally {
    database.close()
  }
}

/** Replace the store with this snapshot. Resolves once it is durable. */
export async function storeNhiDrugTerminologySnapshot(snapshot: SnapshotRows): Promise<void> {
  const rowsByCode = new Map<string, NhiDrugSnapshotIndexedRow[]>()
  for (const [rowIndex, row] of snapshot.rows.entries()) {
    const rows = rowsByCode.get(row[0])
    if (rows) rows.push({ row, rowIndex })
    else rowsByCode.set(row[0], [{ row, rowIndex }])
  }
  const database = await open()
  try {
    const transaction = database.transaction([META, ROWS], 'readwrite')
    const done = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error ?? new Error('NHI drug terminology store write aborted'))
    })
    transaction.objectStore(META).clear()
    const rows = transaction.objectStore(ROWS)
    rows.clear()
    for (const [code, indexedRows] of rowsByCode) rows.put(indexedRows, code)
    transaction.objectStore(META).put(snapshot.manifest.snapshotId, SNAPSHOT_KEY)
    await done
  } finally {
    database.close()
  }
}
