import { useQuery } from '@tanstack/react-query'
import { getFeed } from '../api'
import { dateLabel, day } from '../format'

export function MethodologyPage() {
  const { data: feed } = useQuery({ queryKey: ['feed'], queryFn: getFeed })
  const sections: [string, string[]][] = [
    [
      'Where the times come from',
      [
        feed?.is_synthetic
          ? 'A made-up demo network is loaded right now. Its results are not real service.'
          : 'The schedule the Chicago Transit Authority publishes for developers (GTFS Schedule).',
        feed
          ? `The loaded copy was imported ${day(feed.retrieved_at)} and covers ${dateLabel(feed.valid_from)} to ${dateLabel(feed.valid_until)}. It is updated by hand for now.`
          : 'The schedule’s details are unavailable at the moment.',
      ],
    ],
    [
      'How a ride is chosen',
      [
        'We start at the end of your shift, add closing up, any extra time you stay, and your walk to the stop. A ride counts only if it leaves at least 2 minutes after you arrive, and both the wait and the whole trip are within your limits.',
        'Among those, we show the one that gets you home first. That is not always the first to leave.',
        'Direct rides come first. Where they leave a gap, trips with changes are added, keeping at least 2 minutes for each change on top of any walk.',
      ],
    ],
    [
      'How late you can leave',
      [
        'We repeat that check for every minute of delay up to four hours. The answer is the last minute before the first one where nothing works.',
        '“Tight” means less than 30 minutes of slack, or no more than two rides left before a gap.',
      ],
    ],
    [
      'What it cannot tell you',
      [
        'Scheduled is not guaranteed. ShiftRun does not see delays, cancellations or crowding.',
        'Walks between two stops are estimated from the straight-line distance, so a river or a railway in the way makes them too short.',
        'Walking times are the ones you enter. A scheduled ride says nothing about how safe a stop or a walk is.',
      ],
    ],
    [
      'Your information',
      [
        'There is no account. Your stops and shift are used to answer the question and are not stored on the server or put in the page address.',
      ],
    ],
  ]
  return (
    <>
      <title>How it works | ShiftRun</title>
      <div className="bg-lamp">
        <h1 className="wrap headline pb-6 pt-10 text-[3.5rem] md:pt-14 md:text-[5.5rem]">
          How ShiftRun works
        </h1>
      </div>
      <div className="wrap">
        {sections.map(([title, paragraphs]) => (
          <section
            key={title}
            className="grid gap-x-10 gap-y-3 border-b-2 border-ink py-9 md:grid-cols-[1fr_1.6fr]"
          >
            <h2 className="font-display text-[2rem] font-black leading-none">{title}</h2>
            <div className="max-w-2xl space-y-3 leading-relaxed">
              {paragraphs.map((text) => (
                <p key={text}>{text}</p>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  )
}
