import type { RouteBadge } from '../api'

/**
 * A route with its published colour as a swatch. The name stays in ink because some official
 * pairs, such as white on Orange Line orange, are too low in contrast to read at this size.
 */
export function RouteTag({ route }: { route: RouteBadge }) {
  return (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap font-semibold">
      <span
        aria-hidden="true"
        className="h-4 w-4 self-center rounded-full"
        style={{ backgroundColor: route.color }}
      />
      {route.mode === 'bus' ? `Bus ${route.label}` : route.label}
    </span>
  )
}
