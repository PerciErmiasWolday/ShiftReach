"""RAPTOR: the earliest arrival using at most N vehicles.

Works in rounds. Round 1 finds everywhere reachable with one ride, round 2 with two, and so on.
Each round looks at every line that passes a stop reached in the round before, and rides it once
from end to end. So the answer comes with its number of transfers, and a limit on transfers is
simply a limit on rounds.

(Delling, Pajor, Werneck: Round-Based Public Transit Routing, 2012.)

The same code answers "what is the latest I can leave to be there by 9:00?". Run time backwards:
reverse every line and negate every time, and the latest departure becomes an earliest arrival.
`mirror` in timetable.py does that, and this module never needs to know.
"""

from bisect import bisect_left
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass

from app.limits import check_time


@dataclass(frozen=True)
class Line:
    """Trips making exactly the same stops, in time order, none overtaking another.

    `departures[i][t]` is when trip t leaves stop i. Because no trip overtakes, every such column
    is sorted, and the next vehicle to catch is a binary search away.
    """

    key: int
    stops: Sequence[int]
    can_board: Sequence[int]
    can_alight: Sequence[int]
    arrivals: Sequence[Sequence[int]]
    departures: Sequence[Sequence[int]]
    trips: Sequence[int]
    step_free: bool = True  # vehicles known to take a wheelchair


@dataclass(frozen=True)
class Lines:
    lines: Sequence[Line]
    at_stop: Mapping[int, Sequence[tuple[int, int]]]  # stop -> (index in `lines`, position)


@dataclass(frozen=True)
class Layer:
    """One service day's lines, and the instant its clock starts."""

    lines: Lines
    start: int


@dataclass(frozen=True)
class RideStep:
    line: Line
    trip: int  # position in line.trips
    board: int  # position in line.stops
    alight: int
    departs: int
    arrives: int


@dataclass(frozen=True)
class Label:
    """How a stop was reached: a ride (none in round 0), then perhaps a walk."""

    time: int
    ride: RideStep | None
    boarded_from: "Label | None"  # the label the ride was boarded with
    walk_from: int | None = None
    walk_seconds: int = 0


@dataclass(frozen=True)
class Found:
    rides: int
    arrives: int
    stop: int
    label: Label


Walks = Mapping[int, Iterable[tuple[int, int]]]
BEFORE_EVERYTHING = -(1 << 62)


def search(
    layers: Sequence[Layer],
    walks: Walks,
    sources: Mapping[int, int],
    targets: set[int],
    *,
    max_rides: int,
    change_seconds: int,
    latest: int,
    barred: Collection[int] | None = None,
) -> list[Found]:
    """The best arrival for each number of rides, when more rides mean arriving earlier.

    `sources` maps each starting stop to the time the traveller is there. `latest` is the last
    arrival worth knowing about. `change_seconds` is the margin kept when changing vehicles.
    `barred` asks for a step-free journey: only step-free lines, never using these stops.
    """
    # Two records of the earliest arrival at each stop so far. A ride that arrives a little after
    # someone could have walked there still matters: its passenger may walk on, and the walker,
    # who has had their one walk, may not. So rides are only compared with other rides.
    # A barred stop starts out as "already reached before everything", so nothing can improve on it
    # and it is never used. The loops below need no extra check.
    by_ride: dict[int, int] = dict.fromkeys(barred or (), BEFORE_EVERYTHING)
    best: dict[int, int] = dict(by_ride)
    limit = latest + 1  # beat this to matter; tightens each time a target is reached
    answers: list[Found] = []

    start = {stop: Label(time, None, None) for stop, time in sources.items()}
    reached = _walk_on(start, walks, best, limit)
    limit = _record(answers, 0, reached, targets, limit)  # near enough to walk all the way

    for rides in range(1, max_rides + 1):
        margin = change_seconds if rides > 1 else 0
        found: dict[int, Label] = {}
        for layer in layers:
            check_time()
            # Each line once, from the first stop where we could get on.
            first: dict[int, int] = {}
            for stop in reached:
                for line_index, position in layer.lines.at_stop.get(stop, ()):
                    if position < first.get(line_index, 1 << 30):
                        first[line_index] = position
            for line_index, position in first.items():
                if barred is not None and not layer.lines.lines[line_index].step_free:
                    continue
                _ride(
                    layer.lines.lines[line_index], position, layer.start, reached, margin, by_ride,
                    limit, targets, found,
                )  # fmt: skip
                for stop in targets.intersection(found):
                    limit = min(limit, found[stop].time)
        reached = _walk_on(found, walks, best, limit)
        limit = _record(answers, rides, reached, targets, limit)
        if not reached:
            break
    return answers


def _record(
    answers: list[Found], rides: int, reached: dict[int, Label], targets: set[int], limit: int
) -> int:
    """Keep this round's arrival if it beats those using fewer rides. Returns the new limit."""
    arrivals = [(label.time, stop) for stop, label in reached.items() if stop in targets]
    if not arrivals:
        return limit
    time, stop = min(arrivals)
    if not answers or time < answers[-1].arrives:
        answers.append(Found(rides, time, stop, reached[stop]))
    return min(limit, time)


def _ride(
    line: Line,
    position: int,
    start: int,
    reached: Mapping[int, Label],
    margin: int,
    by_ride: dict[int, int],
    limit: int,
    targets: set[int],
    found: dict[int, Label],
) -> None:
    """Go along one line from `position`, always on the earliest trip we could have caught."""
    trip = len(line.trips)  # not on board yet
    board = position
    boarded_from: Label | None = None
    on_board = False
    for i in range(position, len(line.stops)):
        stop = line.stops[i]
        if on_board and line.can_alight[i]:
            time = start + line.arrivals[i][trip]
            if time < limit and time < by_ride.get(stop, 1 << 62):
                by_ride[stop] = time
                if stop in targets:
                    limit = time
                ride = RideStep(
                    line, trip, board, i, start + line.departures[board][trip], time
                )  # fmt: skip
                found[stop] = Label(time, ride, boarded_from)
        label = reached.get(stop)
        if label is not None and line.can_board[i]:
            # Could we have caught an earlier trip here than the one we are on?
            ready = label.time + margin - start
            if not on_board or ready <= line.departures[i][trip]:
                earlier = bisect_left(line.departures[i], ready, 0, trip)
                if earlier < trip:
                    trip, board, boarded_from, on_board = earlier, i, label, True


def _walk_on(
    arrived: dict[int, Label], walks: Walks, best: dict[int, int], limit: int
) -> dict[int, Label]:
    """Where the next ride can start: the stops just reached, and those a short walk from them.

    One walk, never two in a row, which is why walks start only from `arrived`.
    """
    reached: dict[int, Label] = {}
    for stop, label in arrived.items():
        if label.time < best.get(stop, 1 << 62):
            best[stop] = label.time
            reached[stop] = label
    for stop, label in arrived.items():
        for other, seconds in walks.get(stop, ()):
            time = label.time + seconds
            if time < limit and time < best.get(other, 1 << 62):
                best[other] = time
                reached[other] = Label(time, label.ride, label.boarded_from, stop, seconds)
    return reached
