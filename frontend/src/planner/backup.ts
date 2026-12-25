import { chicagoToday } from '../format'
import { exportText } from './store'

export function downloadBackup() {
  const url = URL.createObjectURL(new Blob([exportText()], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `shiftrun-${chicagoToday()}.json`
  link.click()
  URL.revokeObjectURL(url)
}
