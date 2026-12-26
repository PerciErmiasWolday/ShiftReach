import { money } from '../format'
import type { Tally } from '../planner/types'

/** Goes beside every total that counts two shifts nobody could both work. */
export const ClashNote = ({ clashing }: { clashing: Tally }) =>
  clashing.minutes > 0 && (
    <p className="mt-3 font-medium">
      {money(clashing.gross)} of your planned pay is from shifts that clash.
    </p>
  )
