"""For the tests: asks ordinary Python the browser's questions, on the same timetable."""

import asyncio
import json
import sys
from pathlib import Path

root = Path(__file__).parents[2]
sys.path[:0] = [str(root / "backend"), str(root / "demo")]

from engine import answer  # noqa: E402


async def main() -> None:
    print(json.dumps([await answer(*question) for question in json.load(sys.stdin)]))


asyncio.run(main())
