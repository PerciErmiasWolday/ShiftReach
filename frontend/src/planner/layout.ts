import type { Item } from './types'

export interface Block {
  item: Item
  start: number
  end: number
  lane: number
  lanes: number
}

/**
 * Put overlapping blocks side by side. Blocks are sorted by start; each takes the first lane that
 * is free. A run of touching blocks shares one lane count, so they all get the same width.
 */
export function layOut(items: Item[], date: string): Block[] {
  const blocks = items
    .flatMap((item) =>
      item.parts
        .filter((p) => p.date === date)
        .map((p) => ({ item, start: p.start_minute, end: p.end_minute, lane: 0, lanes: 1 })),
    )
    .sort((a, b) => a.start - b.start || b.end - a.end)
  let run: Block[] = []
  let laneEnds: number[] = []
  const close = () => {
    for (const block of run) block.lanes = laneEnds.length
    run = []
    laneEnds = []
  }
  for (const block of blocks) {
    if (run.length && block.start >= Math.max(...laneEnds)) close()
    const free = laneEnds.findIndex((end) => end <= block.start)
    block.lane = free === -1 ? laneEnds.length : free
    laneEnds[block.lane] = block.end
    run.push(block)
  }
  close()
  return blocks
}
