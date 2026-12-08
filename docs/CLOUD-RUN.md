# WaterOS on Cloud Run

Private test deployment in project `novatek-wateros-prod`, region `africa-south1`. Service `water-works-os`, at https://water-works-os-628717288701.africa-south1.run.app. [Console](https://console.cloud.google.com/run/detail/africa-south1/water-works-os/metrics?project=novatek-wateros-prod).

## What it is

- Synthetic data and the in-memory graph only. Timebase stays on this machine, so `WWOS_KG_BACKEND` isn't set.
- Claude runs through Anthropic's first-party API (`LLM_PROVIDER=anthropic`). Its key is in Secret Manager (`anthropic-api-key`), mounted as `ANTHROPIC_API_KEY`, and only the `wateros-run` service account may read it. Vertex AI has no Claude quota on this project yet (the requests of 20 Aug 2026 were denied); see "Claude's API key" for the switch. Until `front-door.sh` has run, agents give deterministic answers.
- People sign in with Google through IAP. Only the addresses in `IAP_USERS` get in. Anonymous requests never reach the app.
- Scales to zero, and keeps what people and agents changed across restarts and redeploys (see "Saved state").
- `.gcloudignore` is an allowlist. `packages/packs/water/data/geo/` stays on this machine. The anatomy figures in `web/figures/` are uploaded, in their blueprint colours, except CHL-A and CHL-B: sync refuses a zone above technician clearance.

Operators (`WWOS_OPERATORS`) are demo operators: each signed-in address may act as any persona (`email=*`). Per-person limits come later, with real users.

## Saved state

`WWOS_STATE_FILE` names one JSON file (`src/state.mjs`). It holds what changed after the seed: objects and links, the hash-chained audit log, the agent runs, autonomy settings, the id counters and the plant clock. The server writes it every 30 s and on SIGTERM, which Cloud Run sends before stopping an instance. A start lays the file over a fresh seed, so a redeploy's seed fixes still show, except on objects someone has changed.

- **Where.** Bucket `gs://novatek-wateros-prod-water-works-os-state` (`STATE_BUCKET`), in `africa-south1`, mounted at `/state`. Only `wateros-run` may write it. Soft delete keeps overwritten snapshots for 7 days.
- **Limits.**
  - A crash, as opposed to a normal stop, loses up to 30 s.
  - Undo is not available for a decision made before a restart.
  - Copilot chat sessions, "Mark seen" and muster start empty.
  - `--max-instances 1` must stay: a second instance would overwrite the first's saves.
- **Start over.** Delete the object, then restart: `gcloud storage rm gs://novatek-wateros-prod-water-works-os-state/wateros-state.json`.
  A state file that cannot be read (cut off, or not JSON) is not a crash loop: the start moves it to `wateros-state.json.corrupt.bak` and starts a fresh demo. To try to recover it, fetch the `.corrupt.bak`, fix it by hand and copy it back as `wateros-state.json` before the next start. A later set-aside overwrites that `.corrupt.bak`.
- **Release note: context pack shows "behind" once.** The pack hash no longer depends on the order extensions load in, which changes it once. After this deploy the saved context pack shows "behind", so an engineer proposes a new version and the works manager releases it (Agents, then Connect an assistant).
- **Roll back a bad save.** `gcloud storage ls --soft-deleted gs://novatek-wateros-prod-water-works-os-state/`, then `gcloud storage restore` the generation you want.
- **Format 2 (packs), once.** The save now names its pack (format 2). A start that finds a format 1 file moves it to `wateros-state.json.v1.bak` and starts a fresh demo. A later set-aside overwrites that `.v1.bak`.
  - **Deploy order.**
    1. Run `front-door.sh`.
    2. Open the app once. Cloud Run only gives CPU while a request runs, so the 30 s save needs a visit.
    3. Wait until `wateros-state.json` is format 2 (`gcloud storage cat gs://novatek-wateros-prod-water-works-os-state/wateros-state.json | head -c 20` shows `{"v":2`).
    4. Re-run `deploy/gcp/mcp-carveout.sh` with the same arguments, so the carve-out runs the new image.

    Until steps 3 and 4 are done, the carve-out answers `503` on `/mcp`. An old-image carve-out cannot read format 2, and a new-image one refuses a format 1 file ("state format 1, expected 2"). Only the main service sets a format 1 file aside.
  - **Rollback to a revision from before format 2.** That revision cannot read format 2 and crash-loops on start. Do these in this order:
    1. Move traffic to the old revision (`gcloud run services update-traffic water-works-os --project novatek-wateros-prod --region=africa-south1 --to-revisions=OLD_REVISION=100`), or stop the new one. If you restore the file first, the new revision's 30 s save or its SIGTERM save writes format 2 over it, and the old revision crash-loops again.
    2. Wait until the new revision has no running instances (Console: the service's Metrics tab, container instance count by revision). An idle instance can stay up for some minutes after its last request, and its SIGTERM save would write format 2 over the restored file.
    3. Put the old file back: `gcloud storage mv gs://novatek-wateros-prod-water-works-os-state/wateros-state.json.v1.bak gs://novatek-wateros-prod-water-works-os-state/wateros-state.json`. Or `gcloud storage rm` the state to start fresh. Either way, every change made since the deploy is lost.
    4. Move the carve-out's own traffic back to its revision from before the deploy: `gcloud run services update-traffic water-works-os-mcp --project novatek-wateros-prod --region=africa-south1 --to-revisions=OLD_MCP_REVISION=100`. Otherwise it stays on the new image, refuses the format 1 file and answers `503`. Re-running `deploy/gcp/mcp-carveout.sh` does not help after a traffic move: the script deploys the image in the main service's template, and moving traffic leaves that template on the new image. The other route is to roll the main service back with `gcloud run deploy water-works-os --project novatek-wateros-prod --region=africa-south1 --image OLD_IMAGE`, which changes the template; after that, re-running the script picks up the old image.
  - **Old generations.** A soft-deleted generation saved before this deploy is format 1. The current code sets it aside instead of resuming it, so restore one only on a revision from before format 2.
- **Locally.** Unset, as before, every start is fresh. `WWOS_STATE_FILE=state.json npm start` keeps state between runs.

## Open it

Browse to https://water-works-os-628717288701.africa-south1.run.app and sign in with Google. IAP checks the address against `IAP_USERS`, and the app checks IAP's signed token again.

## Set up and redeploy

Every project-specific value lives in `deploy/gcp/front-door.env` (the parameters are listed in `front-door.env.example`). One script does it all: APIs, the `wateros-run` service account with access to Claude (the key's secret, or `roles/aiplatform.user` for Vertex), IAP's custom OAuth client when the project has no organisation (see below), the deploy with `--iap --no-allow-unauthenticated`, who may sign in, a monthly budget with alerts at 50%, 90% and 100%, and an uptime check with an email alert.

```
DRY_RUN=1 bash deploy/gcp/front-door.sh    # prints each gcloud command, runs none
bash deploy/gcp/front-door.sh              # does it; safe to run again
```

`VERTEX_REGION=global` and `LLM_MODEL=claude-opus-5-5` were confirmed in Model Garden on 2026-11-07; Claude Opus 5.5 is served from the global endpoint only. The script uses `--source .`, so it redeploys the code too.

What a re-run does not change:
- **The budget and the alert email.** A budget or email channel that already exists is left as it is, so a new `BUDGET_USD`, `BUDGET_CURRENCY` or `ALERT_EMAIL` has no effect on it. Edit them in the Console: Billing → Budgets & alerts, and Monitoring → Alerting → Edit notification channels. `BUDGET_CURRENCY` must be the billing account's currency (a South African company account may be ZAR).
- **Who may sign in, when someone leaves `IAP_USERS`.** The script only adds IAP bindings. Remove the old one by hand:

  ```
  gcloud iap web remove-iam-policy-binding --project novatek-wateros-prod --resource-type=cloud-run --service=water-works-os --region=africa-south1 --member=user:EMAIL --role=roles/iap.httpsResourceAccessor
  ```

  Until then IAP still lets that address in. After the re-run the app refuses it anyway, because the address is no longer in `WWOS_OPERATORS`, but the static app shell and figures still load.

Before each deploy, check what will leave the machine with `gcloud meta list-files-for-upload`. `deploy/` is not in the allowlist, so it stays here.

## Claude's API key

**First run.** The script reads the key only from `ANTHROPIC_API_KEY` in your shell, never from a file. It reads it only while the secret has no version yet. Copy it from `.env` into the same shell without printing it. The line in `.env` must be `ANTHROPIC_API_KEY=sk-...`, without quotes.

```
export ANTHROPIC_API_KEY=$(sed -n 's/^ANTHROPIC_API_KEY=//p' .env | tr -d '\r')
DRY_RUN=1 bash deploy/gcp/front-door.sh    # a dry run cannot see the secret's versions, so it wants the key too
bash deploy/gcp/front-door.sh
```

The key reaches Secret Manager on gcloud's standard input. It never appears in the output, in a dry run, or in a `bash -x` trace. Later runs find the secret's version and need no key.

**Rotate it.** Export the new key the same way, then add a version and redeploy, so a fresh instance reads `:latest`:

```
printf %s "$ANTHROPIC_API_KEY" | gcloud secrets versions add anthropic-api-key --data-file=- --project novatek-wateros-prod
bash deploy/gcp/front-door.sh
gcloud secrets versions list anthropic-api-key --project novatek-wateros-prod      # then disable the old one:
gcloud secrets versions disable OLD_VERSION --secret anthropic-api-key --project novatek-wateros-prod
```

**Spend.** The GCP budget (`BUDGET_USD`) does not see Anthropic's bill, so set a monthly spend limit in the [Anthropic Console](https://console.anthropic.com/settings/limits) as well.

**Switch to Vertex AI** once Claude quota is granted: set `LLM_PROVIDER=vertex` in `front-door.env` and run the script again. It grants `roles/aiplatform.user`, sets the Vertex variables, and redeploys with `--clear-secrets`, so the key is no longer mounted. The secret itself stays until you delete it (`gcloud secrets delete anthropic-api-key --project novatek-wateros-prod`). To switch back, set `LLM_PROVIDER=anthropic`. The script then grants no Vertex role, but it does not revoke one granted earlier.

## IAP sign-in without an organisation

A project with no organisation needs this: `gcloud projects get-ancestors PROJECT` lists only the project. IAP's Google-managed OAuth client admits only users inside an organisation, so without a custom OAuth client no address in `IAP_USERS` can sign in. A project inside an organisation needs this too if any `IAP_USERS` address is outside it, such as a Gmail address. Check yours with that command before you start.

Creating the client is a one-time step, done by hand in the Console; it cannot be scripted. In the project's [Google Auth Platform](https://console.cloud.google.com/auth/overview):

1. **Branding:** set an app name. The user support email is `ALERT_EMAIL`.
2. **Audience:** choose External, and leave the publishing status on Testing. Add every `IAP_USERS` address as a test user.
3. **Clients → Create client → Web application.** After it is created, open it and add the authorised redirect URI `https://iap.googleapis.com/v1/oauth/clientIds/CLIENT_ID:handleRedirect`, with CLIENT_ID replaced by the client's own id.
4. **Download the JSON** to a folder outside the repo; it holds the client secret. Set `IAP_OAUTH_CLIENT_FILE` in `front-door.env` to its absolute path, with forward slashes (`C:/Users/you/secrets/wateros-iap-client.json`).

`front-door.sh` looks up the organisation itself. With none, it stops before changing anything until `IAP_OAUTH_CLIENT_FILE` names the file. It then applies the client to IAP at the project level (`gcloud iap settings set`), before the deploy turns IAP on. The secret goes through a temporary file that only you can read, which is deleted when the script ends. It never appears in the output, in a dry run either.

## Move to the company project

1. Copy `deploy/gcp/front-door.env.example` to `deploy/gcp/front-door.env` and set `PROJECT`, `REGION`, `BILLING_ACCOUNT`, `ALERT_EMAIL`, `IAP_USERS`, `LLM_PROVIDER`, `VERTEX_REGION` and `LLM_MODEL`.
2. If the project has no organisation, or any `IAP_USERS` address is outside it, follow "IAP sign-in without an organisation" and set `IAP_OAUTH_CLIENT_FILE`.
3. With `LLM_PROVIDER=anthropic`, export the key first (see "Claude's API key").
4. Run `DRY_RUN=1 bash deploy/gcp/front-door.sh`, read the plan, then run it without `DRY_RUN`.
5. With `LLM_PROVIDER=vertex`, check the Claude model is enabled in Model Garden for the new project, with quota.

## Remove it

```
gcloud run services delete water-works-os --region africa-south1 --project novatek-wateros-prod
```
