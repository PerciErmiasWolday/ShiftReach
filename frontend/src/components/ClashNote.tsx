import { money } from '../format'
import type { Tally } from '../planner/types'

/** Goes beside every total that counts two shifts nobody could both work. */
export const ClashNote = ({ clashing }: { clashing: Tally }) =>
  clashing.minutes > 0 && (
    <p className="mt-3 font-medium">
      {money(clashing.gross)} of this pay is from shifts that clash, so you may not be able to earn
      all of it.
    </p>
  )
