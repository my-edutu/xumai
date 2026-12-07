# XUM AI Advanced Intelligence

Reason, Agent, Robotics, Code, Verify, Shield, Synthetic and Studio share one assignment, quality, funding and delivery workflow. Contributors enter through Advanced Intelligence on Home. Operators use the Advanced Intelligence section in the existing admin console. Enterprise customers use their company console or the scoped HTTP API.

## Running the local acceptance suite

Use PostgreSQL 16 client and server tools, PostgREST, Python 3, Node 24, FFmpeg and ffprobe. Install the contributor and code-worker lockfiles before running the suite. The contributor development dependencies include Deno for the Edge type check. These commands run from the repository root.

```sh
npm ci --prefix xum_ai_app
npm ci --prefix supabase/workers/code
npm --prefix xum_ai_app run typecheck
python3 supabase/tests/advanced_acceptance.py
node --test supabase/workers/code/sandbox.test.mjs supabase/workers/webhooks/delivery.test.mjs
node --test supabase/functions/v1/handler.test.mjs supabase/functions/model-assistance/handler.test.ts
xum_ai_app/node_modules/.bin/tsx --test xum_ai_app/tests/unit/*.test.ts xum_ai_app/tests/studioExports.test.ts shared/tests/advancedUpload.test.ts
```

For the browser round trip, rerun the Python suite with `XUM_BROWSER_E2E=1`, `XUM_PLAYWRIGHT_MODULE` pointing to an installed Playwright package and `XUM_CHROME_PATH` pointing to Chromium or Chrome. Set `XUM_FFMPEG` and `XUM_FFPROBE` if the executables are outside PATH. The runner creates a temporary PostgreSQL cluster, starts PostgREST on loopback, imports the legacy dependencies, applies the advanced migrations in order, and removes the cluster on exit. Identities, JWTs, company balances, test data and reviewer decisions belong to that fixture.

The Robotics browser fixture uses the same Playwright, Chrome and FFmpeg environment variables. Run `node xum_ai_app/tests/browser/roboticsCapture.mjs`. The Studio drawing test takes `PLAYWRIGHT_MODULE` and uses the installed Chrome channel. Run `node --test xum_ai_app/src/components/studioEditorBrowser.test.cjs xum_ai_app/src/components/studioEditorModel.test.mjs`.

## Acceptance evidence

| # | Requirement | Local evidence |
| --- | --- | --- |
| 1 | Administrator configures a task | Signed staff RPC creates a draft for each module. In Chrome, an administrator selects the support-desk template, configures its budget and qualifications, saves the draft and publishes it. |
| 2 | Budget precedes publication | Publishing fails before allocation. Retrying the same allocation reserves the company wallet balance once. |
| 3 | Qualifications restrict paid work | The server checks the monetization assessment, module credential, score and task-specific competency. Feed tests cover access before and after qualification. A qualified contributor opens the Reason marketplace from Home, saves a draft and recovers it after reloading. |
| 4 | Contributor completes an assignment | The browser accepts and submits all eight task types through the contributor screens and a local PostgREST server. It grades a JavaScript submission with the QuickJS worker, annotates a private Studio image and registers a Robotics video. |
| 5 | Draft and upload recovery | Revision checks reject stale drafts. The browser fixtures recover a Reason draft and a saved Agent worksheet, including a desktop handoff and an ownership check. The TUS transport tests resume from the server offset after a dropped response and verify the assembled bytes. The Robotics browser test signs and plays the same uploaded clip from an independent reviewer account. |
| 6 | Submission and metadata persist | Versioned submissions retain task version, structured module records and linked private assets. Snapshot assertions cover all eight modules. |
| 7 | Automated checks run | Fixtures cover schema rejection, reasoning arithmetic, credited spreadsheet outcomes, JavaScript execution, rights-gated evidence, FFmpeg inspection and Studio geometry. Verify uses a deterministic source-access response in this suite. |
| 8 | Independent human review | A submitter cannot review their own work. A different qualified reviewer records a score, reason and decision. Source, media and sensitive-content controls apply before approval. |
| 9 | Earnings are idempotent | Concurrent approvals produce one contributor entitlement and one entitlement per eligible reviewer. A rolled-back local test enables earnings and runs posting twice against the existing wallet ledger. |
| 10 | Rejections can be appealed | The contributor receives the rejection reason, appeals, and receives the administrator's revision decision. |
| 11 | Approved data becomes a dataset | A versioned snapshot contains the eight approved submissions. Export tests check the supported formats against representative geometry. The HTTP suite downloads JSONL for a mixed campaign and YOLO for its Studio subset. A company operator creates an Agent dataset in the browser, requests its JSONL export and downloads approved records. |
| 12 | Enterprise can retrieve its results | The production Edge handler runs through a local Deno-compatible entry point against PostgREST. A scoped company key exercises all eleven routes, reads approved results and downloads a JSONL file set. A local Storage signing fixture checks the requested expiry. |
| 13 | Private enterprise data stays tenant-scoped | The fixture rejects a foreign company key, a missing scope, an unregistered key and another contributor's storage write. |
| 14 | Consent and licensing travel with records | Snapshots include the agreed versions, consent time, validation status, quality evidence and a project-specific contributor pseudonym. |
| 15 | Admin can monitor work | Overview assertions reconcile the project, approvals, appeals and contributor/reviewer spend. |
| 16 | Existing workflows remain operational | The suite exercises the existing task feed and Monetization Center RPC. A separate browser fixture displays Lexicon, correction and standard submissions and verifies each vote against the expected outgoing HTTP request. The existing monetization regression scripts cover verified assessments, admin access and the withdrawal freeze. |

## Operating the workflow

1. Apply the existing business, identity, company wallet and monetization schemas before the advanced migrations. Keep `xum_advanced` private. The named public RPCs enforce access using the existing account identity. The app requires a signed Clerk token accepted by Supabase. The local fixture substitutes signed test identities.
2. Provision the operator's subject in `xum_advanced.staff_grants`. Verify the existing company identity and wallet currency. New modules start disabled. Enable the module being piloted in the admin console.
3. Create the project and the module task. Configure the output schema, protected rubric, eligibility threshold, consent and license versions and the terms to display, quota, review count, rewards and deadline. Supply actual private inputs in `advanced-inputs` under the project ID. Generated material needs staff verification before publication.
4. Allocate from the existing company's available balance using a unique reference and integer minor units. Publication checks the outstanding contributor and reviewer budget. The contributor sees the reward, completes training when required, accepts the terms and works against the published task version.
5. Run the applicable workers. Reviewers examine the submitted work and evidence. An administrator resolves escalations and appeals. A code or media job waiting for a worker appears as pending in the workflow.
6. Build a versioned dataset from approved work. Select one module to package a Studio or other module-specific subset of a mixed campaign. Retrieve through the company identity or a scoped enterprise key. Media links expire after five minutes. JSONL, CSV and Parquet support general records. COCO, VOC, YOLO, WebVTT and custom projections require compatible Studio data. The API returns the manifest and encoded file contents.

The financial launch controls remain authoritative. Approved work creates a held entitlement in its original campaign currency while earnings are disabled. When enabled under the existing program, eligible postings update the existing USD wallet and reference a single ledger transaction. The admin console can post up to 500 eligible held earnings per project per request once the earnings program is enabled. Withdrawal availability is controlled separately. The test suite uses disposable balances.

## Authoring coding assignments

On the web, CodeMirror provides line numbers, syntax highlighting, keyboard editing, undo and redo for the source or test suite. Mobile uses the native multiline editor. Both save to the same versioned assignment draft. In **Create task draft**, select **Code** and choose a coding assignment type. Generation, debugging and optimization grade the contributor’s implementation against protected cases. Documentation collects the function contract and a usage example. Code reviews reference numbered source lines, describe the impact and recommend a change. AI solution comparisons retain a separate assessment for each candidate and the contributor’s preference.

For test generation, put the function contract in the contributor configuration. Put the reference implementation and the deliberately incorrect alternatives in the protected validation rules. Contributors submit JSON cases with an argument array and one expected return value or exception name. The grader checks every case against the reference. Each alternative must produce a different result on at least one submitted case. The reviewer can inspect the exact test cases and the grading totals.

For a repository issue, create a snapshot from a local Git checkout that the campaign has permission to use. This example reads the file from the selected commit and writes the import document to the current directory.

```sh
python3 supabase/tools/repository_source.py --repo /path/to/authorized/repo \
  --revision HEAD --file src/sum.js --url https://example.org/team/arithmetic \
  --issue 'Correct signed addition' --license-reference 'Contributor agreement 42' > source.json
```

Select **Repository issue**, import the JSON file and supply the entry point and protected tests. The portal shows the commit and path. Publication verifies the source checksum. The approved record retains the original blob identifier, source, usage permission, issue, submitted implementation and test counts. This workflow grades one source file per assignment.

The worker parses JavaScript and Python for unreachable statements and empty error handlers. It compares identifiers and token sequences after removing shared starter code. Substantial similarity between different contributors’ submitted solutions within the same campaign routes the work to expert review. The report contains an aggregate match score. An expert decides whether the reuse is appropriate.

## Workers and enterprise integration

| Service | Start command or entry point | Dependencies |
| --- | --- | --- |
| Code grader | `node supabase/workers/code/worker.mjs` | QuickJS and Acorn for JavaScript. The Python static parser uses Python 3. Executing Python submissions requires a dedicated OCI host with Docker and an already available, digest-pinned `XUM_PYTHON_IMAGE`. |
| Evidence and video inspection | `node supabase/workers/quality/worker.mjs` | FFmpeg, ffprobe, private Storage reads and HTTPS access to public evidence URLs. The worker records source accessibility. The human reviewer checks the claim against the cited evidence. |
| Outbound webhooks | `node supabase/workers/webhooks/worker.mjs` | An approved destination and the same 32-byte base64 AES-GCM key as the enterprise function, supplied as `ADVANCED_WEBHOOK_ENCRYPTION_KEY`. |
| Enterprise API | `supabase/functions/v1/index.ts` | Use `supabase/functions/v1/openapi.json` for the routes and payloads. Hashes authorize inbound enterprise keys. Encrypted webhook secrets support outbound signatures. |
| Optional model assistance | `supabase/functions/model-assistance` | Configure the provider and record the enterprise's permission for the intended use. See [model assistance](ADVANCED_MODEL_ASSISTANCE.md). |

On the Python grading host, set `XUM_PYTHON_IMAGE` to the locally installed image digest and run `npm --prefix supabase/workers/code run test:python`. The check executes a Python implementation, a raised exception and a contributor-authored test suite through the production container runner.

Workers receive `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from their service environment. Contributor and company clients use their own signed sessions. Task inputs are stored in the private `advanced-inputs` bucket. Assignment-owned uploads use `advanced-assets`.

## Verification boundaries

The contributor web app, admin console and both company web clients built locally. Earlier Expo checks exported iOS and Android JavaScript bundles without bytecode. The native re-export for this revision was interrupted under host resource pressure. Device installation and capture still need a handset test. The contributor type check runs the Expo TypeScript compiler and then Deno’s checker for the five contributor Edge function entry points and their shared imports.

The Agent suite reconstructs the saved work from recorded actions in seven additional applications, including a support desk and document editor. It rejects submissions with forged or unsaved changes. The browser exercises the spreadsheet and support desk. Studio has a separate browser geometry test at 200% zoom. Robotics uses a generated moving clip and an in-memory Storage transport that checks authorization against the local database.

The packaged contributor app loaded the configured Clerk development instance and rendered the email sign-up form in Chrome. The automated sign-up reached the provider’s Cloudflare challenge. An authenticated hosted session and cross-service authorization still need a staging test account. Separate browser checks picked generated audio, image and video files and confirmed each byte count and readable payload.

The webhook delivery worker sent a synthetic payload over public HTTPS. A disposable receiver verified the body and HMAC signature. A local export check generated JSONL, CSV, Parquet and YOLO from 10,000 synthetic records per format and checked each output count, including a Parquet readback.

The EAS preview and production profiles currently use the same Supabase project. The XUM organization has no staging branch and Supabase requires a paid plan for branching. Private hosted Storage, physical device capture, the Python OCI worker, external model responses, deployed webhook processing, hosted export throughput and processor sandbox settlement still need verification in an isolated staging environment.

Robotics captures visual observations and human labels. Calibrated joint positions, forces, robot commands and synchronized sensors require a separate collection program.


## Import a Studio collection

In the company portal, open **Create task draft**, choose the campaign and **Studio**, and enter the annotation instructions, classes, rewards and deadline. Enter a stable **Studio batch reference**, select the source images in **Import local images**, and save. The portal reads each image’s dimensions, uploads it to the campaign’s private Storage folder and creates one draft per image. A file name identifies an image within the batch. Choose distinct file names.

For media already stored in the campaign, use **Import private asset manifest**. Supply a JSON array or one JSON object per line. For example, replace `PROJECT_UUID` with the campaign ID and supply its registered object path.

```json
{"asset_id":"scene-001","asset_path":"PROJECT_UUID/road-001.jpg","file_name":"road-001.jpg","media_type":"image","image_width":1280,"image_height":720}
```

Include original pixel dimensions for images and videos, and duration in seconds for audio and video. To resume an interrupted import, repeat the same reference, template and asset metadata. Previously confirmed assets retain their task IDs. A change to an existing asset or task template returns a conflict. Staff use **Publish Studio batch** to release funded drafts. Publication reserves the contributor and reviewer rewards, and can resume after additional funding.

Contributors browse funded Studio offers in pages of 40 ordered by deadline. The staff task list displays 75 tasks per page. Accepted assignments stay available from the contributor’s workspace.

Company and API downloads include the private source images in `input_assets` on each record. The same entries appear in the export manifest. Each entry supplies the campaign path, a signed download URL and its expiry in seconds. Retrieve the export again to refresh its links. The service batches up to 100 distinct paths per signing request and reuses each link across matching records.

The scoped enterprise endpoint `POST /tasks` accepts `project_id`, `batch_reference`, `template` and `assets`. Each request can contain up to 100 assets within the 256 KiB gateway limit. The response includes the created and existing counts and an asset-to-task-ID mapping. See the task definition in the [enterprise API specification](../supabase/functions/v1/openapi.json).

The local PostgreSQL/PostgREST benchmark imported and published 10,000 distinct tasks in 17.82 seconds with pre-registered image objects. It verified the reserved budget and all task versions, then approved and exported one annotation. File transfer, production infrastructure and human annotation time fall outside this measurement. Set `XUM_STUDIO_BATCH_BENCHMARK=1` when running `supabase/tests/advanced_acceptance.py` to repeat it.
