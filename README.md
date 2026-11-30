# Tramontane

Tramontane is a standalone web UI for [OpenStack Mistral](https://opendev.org/openstack/mistral),
written in Go. A single static binary serves the frontend and proxies the
Mistral v2 API. No Node.js toolchain is needed: the frontend is plain ES
modules embedded in the binary.

Features:

- **Visual workflow designer**: drag tasks from a palette (actions and
  sub-workflows come from your Mistral), connect them with on-success,
  on-error and on-complete ports, set conditions, and configure input,
  publish, with-items, join, retry, timeouts and more. Undo/redo, auto layout,
  direct and reverse workflows.
- **YAML editor** next to the designer (CodeMirror), with YAQL completion
  and checks inside `<% %>`. The YAML and the designer stay in sync, key
  order is kept, and you can validate against Mistral before saving.
- **YAQL help** in the designer: completion, checks with fixes, condition
  and loop builders, and previews using the data of a past execution.
- **Actions**: parameters with their documentation, and a test run of a
  task's action whose result feeds the previews.
- **Executions**: live graph of task executions (built from
  `runtime_context.triggered_by`, like CloudFlow), path highlighting, a
  definition view colored by task state, task results and published vars,
  action execution input/output, sub-workflow links, pause/resume/cancel,
  rerun or skip failed tasks, and run again with the same input.
- **Run dialog** with a typed form built from the workflow input (or raw
  YAML), a stored or custom environment, and the target task of reverse
  workflows.
- Workbooks, ad-hoc actions (run or create), and lists with server-side
  search, filters and paging for tasks, action executions, cron triggers
  and environments.
- Dashboard with 24h activity, light and dark themes.

## Run with docker compose

UI only, pointing to an existing Mistral API:

```sh
MISTRAL_URL=http://mistral.example.org:8989 docker compose up -d
```

UI with a complete Mistral stack (MariaDB, RabbitMQ, API, engine, executor),
built from the Mistral source in `../mistral` (override with `MISTRAL_SRC`):

```sh
docker compose --profile mistral up -d --build
```

Then open <http://localhost:8080>.

## Run without docker

```sh
go build -o tramontane .
MISTRAL_URL=http://127.0.0.1:8989 ./tramontane
```

## Configuration

| Variable | Default | Description |
|---|---|---|
| `LISTEN` | `:8080` | Listen address |
| `MISTRAL_URL` | | Mistral API root, without `/v2`. With keystone auth it can be left empty to use the `workflowv2` catalog endpoint |
| `AUTH_MODE` | `none` | `none` (Mistral with `auth_enable = false`), `keystone` (users sign in with their OpenStack credentials) or `service` (the UI uses the `OS_*` credentials below for everyone) |
| `KEYSTONE_URL` / `OS_AUTH_URL` | | Keystone URL |
| `OS_USERNAME`, `OS_PASSWORD`, `OS_PROJECT_NAME`, `OS_USER_DOMAIN_NAME`, `OS_PROJECT_DOMAIN_NAME` | | Credentials for `service` mode |
| `OS_REGION_NAME`, `OS_INTERFACE` | `public` | Used to pick the endpoint from the catalog |
| `INSECURE` | `false` | Skip TLS verification towards Keystone and Mistral |

In `keystone` mode, tokens stay on the server. The browser only gets an
HttpOnly session cookie, and logging out revokes the token.

## Security

- Writes need an `X-Requested-With` header and a same-origin `Origin`, so
  other sites cannot send requests with the user's session.
- Pages are served with a strict Content Security Policy and cannot be
  framed.
- The proxy only forwards the Mistral v2 API, drops browser cookies and
  credentials, and ends the session when Mistral answers 401.
- Logs hold the method, path and status, never query strings or bodies.
- Sessions live in memory: users log in again after a restart, and several
  replicas need sticky sessions.

## Layout

- `main.go`, `auth.go`: HTTP server, Keystone login, Mistral API proxy
  (`/api/*` → `$MISTRAL_URL/v2/*`)
- `yamlconv.go`: YAML ↔ JSON conversion that keeps key order, used by the
  designer
- `security.go`: security headers and cross-site request checks
- `web/`: frontend (`js/graph.js` layout and canvas, `js/designer.js` visual
  editor, `js/wfmodel.js` Mistral DSL model, `js/yaql/*` YAQL engine and
  help, `js/pages/*` screens)
- `web/vendor/codemirror`: CodeMirror 5.65.18, unmodified (MIT)

Designer node positions are stored in the browser (localStorage). Mistral
definitions have no place to keep them.
