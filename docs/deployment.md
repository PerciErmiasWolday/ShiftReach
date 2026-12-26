# Putting ShiftRun on the internet

**Nothing is deployed.** The files are ready; creating an account, paying and deploying are yours to do.

- [Which host](#which-host)
- [Deploy to Fly.io](#deploy-to-flyio) (recommended)
- [Deploy to your own server](#deploy-to-your-own-server)
- [Watching it](#watching-it)
- [Going back to an earlier version](#going-back-to-an-earlier-version)
- [Settings](#settings)

How the parts fit together: [architecture.md](architecture.md#deployment).

## What it needs

Measured on December 25, 2026 with the full CTA schedule.

| Need | Measured | Provide |
|---|---|---|
| Memory, server | 327 MB at most in the benchmark | 1 GB, shared with the next line |
| Memory, schedule import | 125 MB at most, for about 40 seconds | |
| Disk that survives restarts | 312 MB, twice that during an import | 2 GB |
| Temporary disk | 100 MB for the download | Any |
| Processor | On a laptop: a new week 0.9 s, a trip 0.13 s; 30 new weeks at the same moment, 6.7 s for the last | One shared core should do for 10 to 30 people. **Not measured on a host's shared core, which is slower** |
| Processes | One. Each would hold its own timetable | |
| Pages | 0.5 MB, served by the same container | No separate host |
| HTTPS | Required: the plan is sent with every question | |

One server cannot be copied to handle more people without another disk. For 30 people that does not matter.

## Which host

For $0 there is the [online demo](demo.md): static files, with a made-up timetable. The hosts below run the full app.

Prices were read from the companies' own pages on December 25, 2026, in US dollars before tax. Check them
again before paying.

| Host | Monthly | Disk that lasts | HTTPS | Daily refresh | Work for you |
|---|---|---|---|---|---|
| [**Fly.io**](https://fly.io/docs/about/pricing/), 1 GB | **About $7.00**: $6.70 and 2 GB of disk at $0.15 per GB | Yes, one disk per machine | Included, with an address | In the same container | Little |
| [DigitalOcean](https://www.digitalocean.com/pricing/droplets) server, 1 GB | $6.00, plus a domain name | 25 GB | Caddy, prepared | Second container | You look after the server |
| [AWS Lightsail](https://aws.amazon.com/lightsail/pricing/) server, 1 GB | $7.00, plus a domain name | 40 GB | Caddy | Second container | The same |
| [Railway](https://docs.railway.com/reference/pricing/plans) | About $10 per GB of memory in use, plus processor time | Yes, $0.15 per GB | Not confirmed | In the same container | Little; the bill varies |
| [Hetzner](https://www.hetzner.com/cloud/regular-performance/), US, 2 GB | €17.99 before VAT, marked unavailable | Included | Caddy | Second container | You look after the server |
| [Render](https://render.com/pricing) | $25.00 for 2 GB; no 1 GB plan was listed. Disk $0.25 per GB | Yes | Included | Its [cron jobs cannot use the disk](https://render.com/docs/disks) | Little |
| DigitalOcean App Platform | $10 to $12 | [**No**](https://docs.digitalocean.com/products/app-platform/details/limits/) | Included | | Does not fit |

**Free plans**

- [Render's](https://render.com/docs/free) has 512 MB, no lasting disk, and sleeps after 15 minutes. Does not fit.
- [Railway's](https://docs.railway.com/reference/pricing/plans) has 0.5 GB of memory. Does not fit.
- [Google Cloud Run](https://cloud.google.com/run/pricing) stops when idle, and no lasting disk was found in its
  pricing. The 312 MB schedule would have to be fetched on each start. Does not fit well.
- [Oracle's](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) is large
  enough on paper, but Oracle may take back a server that is idle for 7 days, and a small beta is idle.
- [Fly.io's](https://docs.fly.io/about/free-plan.md) gives $5 of use a month once you add a card. ShiftRun uses about
  $7, and past $5 the whole month is charged. Do not count on it.

**Recommendation: Fly.io, about $7 a month.** DigitalOcean is a dollar cheaper, but the domain name uses
that up, and you would have to keep the server updated yourself. The same images run on both, so you can move
later. No spending cap for machines was found in Fly.io's documentation. The price given is for its cheapest
regions; Chicago's was not shown and may differ a little.

## Deploy to Fly.io

This starts something that costs money. You need an account with a payment card.

1. Install the tool and sign in: `brew install flyctl`, then `fly auth login`.
2. In `fly.toml`, change `app` to a name of your own. The address becomes `https://that-name.fly.dev`. Fill in
   `VITE_FEEDBACK_TO`. Everyone who opens the page can see it, so consider a separate address.
3. Create the app and its disk, then start one machine:

   ```bash
   fly apps create that-name
   fly volumes create schedule --size 2 --region ord --scheduled-snapshots=false
   fly deploy --ha=false
   ```

   `--ha=false` matters. Without it Fly.io starts two machines, for twice the price.
4. The first schedule download takes a few minutes. Until then planning works and rides say the
   schedule is not available. It is ready when this shows `"status":"ok"`:

   ```bash
   curl https://that-name.fly.dev/api/v1/health
   ```

5. Open the address on your phone. Add a job and a shift, look up a trip, download a copy. If a new week takes more
   than about 5 seconds, change `size` to `shared-cpu-2x` in `fly.toml` and deploy again. With 2 GB of memory that
   machine was listed at $13.39 a month.
6. For Google Calendar, add the new address to the client ID: [google-calendar.md](google-calendar.md).

Update later with `fly deploy`. To stop paying, delete the app: `fly apps destroy that-name`. Nobody loses a
schedule, since those are in people's browsers.

`fly.toml` follows Fly.io's [reference](https://fly.io/docs/reference/configuration/). The container was tested here,
**but not on Fly.io itself**.

## Deploy to your own server

For any Linux server with Docker, 1 GB of memory and a domain name that points to it.

1. Building needs more memory than running. On a 1 GB server, add swap first:

   ```bash
   sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   ```

2. Open ports 80 and 443 only, plus SSH for yourself. Turn on automatic security updates.
3. Copy the project there. Copy `.env.example` to `.env` (git ignores it) and fill in at least:

   ```
   SHIFTRUN_DOMAIN=shiftrun.example.com
   VITE_FEEDBACK_TO=beta@example.com
   VITE_GOOGLE_CLIENT_ID=
   ```

4. Start it:

   ```bash
   docker compose -f compose.yaml -f compose.https.yaml up -d --build
   ```

Caddy gets the certificate by itself once the domain name points to the server.

## On your own computer

```bash
docker compose up --build        # http://localhost:8080
```

`docker compose down` stops it. Adding `-v` also deletes the downloaded schedule.

## Watching it

`/api/v1/health` answers with one word and the reason:

| Answer | Meaning | What to do |
|---|---|---|
| 200, `"status":"ok"` | All is well | |
| 200, `"attention"`, `SCHEDULE_ENDS_SOON` | Less than 7 days left | Look at the log. CTA publishes about once a month |
| `REFRESH_FAILING` | Looking for a new schedule has failed for 3 days | The log gives the reason |
| `REFRESH_STOPPED` | Nothing has looked for 3 days | Restart. On your own server, check the `refresh` container |
| `SCHEDULE_EXPIRED` | Today is not covered | Rides cannot be checked. Planning still works |
| 503, `GTFS_FEED_UNAVAILABLE` | No schedule, or a damaged one | The next check replaces it |

Point any outside monitor at that address and have it look for `"status":"ok"`.
`/api/v1/health/live` only says the server is running. The host uses it to restart a stuck server, and a schedule
problem is not a reason to restart.

**When CTA's feed breaks**, the old schedule stays. A new one replaces it only if it loads without errors, covers
today, and has at least half as many trips. After any failure the job waits an hour and tries again. If a much
smaller schedule is correct, accept it by hand: `python -m app.ingest cta`.

**Logs** hold starts, refreshes and crashes. They hold no addresses, trips, wages or schedules. Your host may keep
its own records of visits.

## Going back to an earlier version

People's schedules are in their browsers, so going back never loses them on the server's side.

- **Fly.io.** List earlier versions with `fly releases --image`, then `fly deploy --ha=false --image` followed by the
  image shown for the version you want. Old images can be cleared away, so keep the git tag too
  ([their guide](https://docs.fly.io/blueprints/rollback-guide)).
- **Your own server.** `git checkout v0.4.0-beta.1` (the version you want), then the same `up -d --build` command.

Then check `/api/v1/health` and open the page once.

Two things to know first:

- If the schedule's shape changed (`SCHEMA_VERSION` in `db.py`), the older version calls the file unusable and
  downloads it again. Rides are missing for a few minutes.
- If the shape of saved plans changed (`VERSION` in `store.ts`), older pages cannot open newer plans. They keep them
  aside untouched and say so. Version 0.4 did not change it, so going back from 0.4 to 0.3 is safe.

## Settings

| Name | When | Default | Meaning |
|---|---|---|---|
| `SHIFTREACH_DATA_DIR` | Running | `/data` | Folder of the schedule |
| `SHIFTREACH_WEB_DIR` | Running | `/srv/web` | Folder of the pages. Unset in development |
| `SHIFTREACH_REQUESTS_PER_MINUTE` | Running | 240 | For one visitor. People on one campus network can share an address, so do not go very low |
| `SHIFTREACH_AT_ONCE` | Running | 4 | Questions worked out at the same time. 32 more may wait up to 10 seconds |
| `SHIFTREACH_MOST_SECONDS` | Running | 20 | For one question |
| `SHIFTREACH_VISITOR_HEADER` | Running | None | The header in which your proxy puts the visitor's address. **Set it only behind that proxy**, or visitors can fake it |
| `REFRESH_HOURS` | Running, `single` image | 24 | Hours between looks for a new schedule. 0 turns it off |
| `VITE_FEEDBACK_TO` | Building | Empty | Email address or https form for reports. Public |
| `VITE_GOOGLE_CLIENT_ID`, `VITE_MICROSOFT_CLIENT_ID` | Building | Empty | Turn on Google Calendar and Outlook. Public by design |

A number that makes no sense stops the server with a message.

**Secrets.** None by default. Only the optional calendar service has some: `SHIFTREACH_SYNC_KEY` and the two
`…_CLIENT_SECRET` settings. They and the rest of its settings are described in [calendar-sync.md](calendar-sync.md#3-turn-it-on).
Every setting is also listed in [`.env.example`](../.env.example).

Fixed limits: 8 MB for a request, 20 seconds to send it, and 10,000 occurrences, clashes or trips in one answer.

**Other websites have no access.** Pages and API share one address, so there are no cross-origin (CORS) permissions
at all. Do not add any unless the pages move to another address.

## Changing what is stored

- **The schedule** has no migrations, because it can always be rebuilt. Raise `SCHEMA_VERSION` when the tables change.
- **A person's plan** is in their browser. New fields get a default in `emptyPlan`. A change that a default cannot
  cover needs a higher `VERSION` in `store.ts` and a step that converts the old shape.

## Checks

`.github/workflows/ci.yml` runs the tests, type checks and builds, then starts both images and calls them
(`scripts/check-container.sh`). `backend/benchmarks.py` times real questions; run it by hand, since it needs the feed.
