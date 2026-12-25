import { X } from 'lucide-react'
import { useEffect, useId, useRef, type ReactNode } from 'react'

/**
 * A panel that slides over the page. It is a native modal <dialog>, so the browser handles focus
 * trapping, Escape and returning focus to whatever opened it.
 */
export function Sheet({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return (
    <dialog ref={dialog} aria-labelledby={heading} onCancel={onClose} className="sheet">
      <div className="flex items-center justify-between gap-4 border-b-2 border-ink px-5 py-4">
        <h2 id={heading} className="font-display text-[1.75rem] font-black leading-none">
          {title}
        </h2>
        <button type="button" className="btn-icon" aria-label="Close" onClick={onClose}>
          <X size={22} aria-hidden="true" />
        </button>
      </div>
      {children}
    </dialog>
  )
}
