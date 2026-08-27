# Deployment

Production runs on this box under **pm2**, behind a **cloudflared** tunnel at
`tunnel.reelads.pro`. It is *not* on Vercel.

Deploys are **git-based, immutable releases with an atomic symlink switch**.
Every deploy builds into its own directory and then flips a pointer, so the
running server's files are never modified in place.

---

## Quick reference

```bash
cd /home/hrushi-dev/projects/sakhi

./deploy.sh                 # deploy HEAD
./deploy.sh origin/main     # deploy what's pushed (run `git fetch` first)
./deploy.sh v1.2.0          # deploy a tag
./deploy.sh d4abcdb         # deploy any commit

pm2 list                    # worker status
pm2 logs sakhi              # logs
cat /home/hrushi-dev/deploys/sakhi/current/RELEASE_INFO   # what's live
```

**A deploy takes ~60s** and serves traffic the whole time.

---

## Release format

```
/home/hrushi-dev/deploys/sakhi/releases/20260827-143052-d4abcdb/
                                        └──┬───┘ └──┬─┘ └──┬──┘
                                          date    time   commit
```

`YYYYMMDD-HHMMSS-<short-sha>` — the timestamp sorts chronologically, the sha
identifies the code. `ls -lt releases/` is your deploy history, and each sha
maps directly onto `git log`.

Each release also contains a `RELEASE_INFO` file:

```
ref:        HEAD
commit:     d4abcdb1f2e3...
subject:    Add pm2 deploy script and ecosystem config
deployed:   2026-08-27T14:30:52+00:00
```

---

## Layout

```
/home/hrushi-dev/projects/sakhi/       ← the git repo. You edit here.
                                          Never served directly.

/home/hrushi-dev/deploys/sakhi/        ← what actually runs
├── releases/
│   ├── 20260827-143052-d4abcdb/       ← immutable; source + node_modules + .next
│   ├── 20260827-151233-b4b0b07/
│   └── 20260827-160145-a1b2c3d/       ← live
├── current -> releases/20260827-160145-a1b2c3d
└── shared/
    ├── .env.local                     ← chmod 600, synced from the repo
    ├── .env.production.local
    └── .env.development.local
```

pm2's `cwd` is **`current`** — the symlink, never a real path.

Only the newest 3 releases are kept (`KEEP_RELEASES` to change). The live
release is never pruned, even if it falls outside that window.

---

## How a deploy works

1. **Preflight** — resolve the git ref; refuse if the working tree is dirty.
2. **Extract** — `git archive <ref> | tar -x` into a new release directory.
3. **Env** — sync `.env*` from the repo into `shared/`, symlink into the release.
4. **Warm cache** — copy `current/.next/cache` forward so ISR doesn't start cold.
5. **Install** — `pnpm install --frozen-lockfile`, inside the release.
6. **Build** — `next build`, inside the release, CPU/memory limited.
7. **Activate** — atomically repoint `current` at the new release.
8. **Reload** — `pm2 reload`, one worker at a time.
9. **Verify & prune** — health check, `pm2 save`, delete old releases.

**Steps 1–6 never touch the live release.** That is the entire point.

### Why it's built this way

The previous script rebuilt `.next` *in place* while the old server was still
reading from it. `next build` wipes that directory, so live requests hit missing
files for the whole build — confirmed in the pm2 error log:

```
⨯ Error: Failed to load static file for page: /500
  ENOENT: no such file or directory, open '.next/server/pages/500.html'
```

Roughly 50 seconds of 500s on every deploy. Building into a separate directory
removes the overlap entirely.

### Why the handover is safe

`chdir()` resolves a symlink to an **inode** once, at spawn. A running worker
therefore cannot be dragged onto the new release — it keeps serving from its own
release until it exits, while newly spawned workers resolve `current` fresh.
Both releases serve simultaneously for a few seconds, neither one broken.

Verified: across ~200 requests spanning a flip + reload, **0 failures**, with old
and new workers visibly interleaved.

---

## Rollback

Old releases are still on disk, so rollback is a pointer move — no rebuild:

```bash
cd /home/hrushi-dev/deploys/sakhi
ls -lt releases/                                    # pick a previous release
ln -sfn releases/20260827-151233-b4b0b07 .current.tmp
mv -Tf .current.tmp current                         # atomic
pm2 reload current/ecosystem.config.js --update-env
```

Takes seconds. To roll back *and* rebuild from an older commit instead:
`./deploy.sh b4b0b07`.

---

## Environment variables

Edit `.env*` in **the repo**, as before. Each deploy copies them into `shared/`
(chmod 600) and symlinks them into the release.

- They are gitignored, so `git archive` never includes them — the sync is what
  gets them into a release.
- In production Next reads `.env.production.local`, `.env.local`, `.env.production`,
  `.env` — `.env.development.local` is copied but not read.
- Editing `shared/` directly is pointless: the next deploy overwrites it from the repo.

---

## Paths and overrides

Every path below is a **default, not a hard-coded fact**. `deploy.sh` and
`ecosystem.config.js` both read the same environment variables, so one override
moves the whole setup:

| Variable | Default | What it moves |
|---|---|---|
| `REPO` | `/home/hrushi-dev/projects/sakhi` | which checkout is deployed from |
| `DEPLOY_ROOT` | `/home/hrushi-dev/deploys/sakhi` | `releases/`, `current`, `shared/` |
| `APP` | `sakhi` | the pm2 process name |
| `PORT` | `3000` | listen port and health check |

```bash
DEPLOY_ROOT=/srv/sakhi APP=sakhi-staging PORT=3001 ./deploy.sh
```

`deploy.sh` exports these before `pm2 reload`, so `ecosystem.config.js` derives
`cwd` from the same value. On `pm2 resurrect` at boot nothing is exported and
they fall back to the production defaults.

Still hard-coded: the Node path (`/home/hrushi-dev/.nvm/versions/node/v24.20.0`)
in `deploy.sh`'s `PATH` and the pm2 `interpreter`. Moving to another box means
changing those too.

## Build resource limits

`next build` uses Turbopack, whose Rust thread pool sizes itself from CPU
affinity. Unconstrained it pins all 4 cores and starves the live server.

```bash
BUILD_CPUS=1 ./deploy.sh        # gentler, slower
BUILD_CPUS=0-2 ./deploy.sh      # 3 cores, faster
BUILD_MEMORY=2G ./deploy.sh
```

Defaults: cores `2,3` and a 3G soft memory cap. Measured at ~1.6 cores average,
~50s build (vs ~33s unconstrained across all 4 cores).

`experimental.cpus: 2` in `next.config.ts` matches the static-generation worker
count to the core budget — `os.cpus().length` ignores affinity, so without it
Next would spawn 3 workers onto 2 cores.

---

## Surviving a reboot

Two things must come back: the tunnel and the app.

- **cloudflared** is a system service (`enabled`), reading `/etc/cloudflared/token`.
  It returns on its own — nothing to do.
- **pm2** needs a boot unit. `pm2 save` (which `deploy.sh` runs after every
  successful health check) only *writes* `~/.pm2/dump.pm2`; something has to
  read it at boot. That something is installed once, as root:

  ```bash
  sudo env PATH=$PATH:/home/hrushi-dev/.nvm/current/bin \
    pm2 startup systemd -u hrushi-dev --hp /home/hrushi-dev
  ```

  This writes a **system** unit (`/etc/systemd/system/pm2-hrushi-dev.service`)
  running as `User=hrushi-dev`. It does **not** need `loginctl enable-linger` —
  lingering only applies to `systemctl --user` units.

Without that unit, a reboot leaves cloudflared tunnelling to a port with nothing
listening: the site is unreachable until someone starts pm2 by hand.

## Upgrading Node

Node is referenced through a **stable symlink**, not a version path:

```
/home/hrushi-dev/.nvm/current -> .nvm/versions/node/vX.Y.Z
```

`deploy.sh`'s `PATH`, pm2's `interpreter`, and the systemd unit all point at
`.nvm/current/bin`, so an upgrade repoints one link instead of editing three
places. The symlink is ours — nvm neither creates nor maintains it.

Note that nvm installs global packages **per version**, so a new Node has no
pm2 until you carry it over:

```bash
nvm install <new-version> --reinstall-packages-from=current   # brings pm2 along
ln -sfn ~/.nvm/versions/node/<new-version> ~/.nvm/current     # repoint
pm2 update                                                    # respawn the daemon
./deploy.sh                                                   # rebuild against it
```

Skipping `--reinstall-packages-from` leaves `.nvm/current/bin/pm2` missing, which
breaks deploys *and* boot resurrection.

## Rules (read before changing anything here)

- **Never run `next build` in `projects/sakhi` while production is up.** That is
  the exact bug this setup exists to fix.
- **Commit before deploying.** `git archive` ships committed code only.
  `ecosystem.config.js` and `next.config.ts` are read *from inside the release*,
  so uncommitted changes to them silently do nothing.
- **`pnpm-workspace.yaml` must stay committed.** It carries `allowBuilds` for
  `sharp`, `protobufjs`, and `@firebase/util` — pnpm blocks dependency install
  scripts unless they are listed there. If the file is missing from a release,
  those scripts are silently skipped and the install still reports success.
  (`sharp` in particular resolves its prebuilt `@img/sharp-linux-x64` binary
  without needing its install script, so it may well survive — but the release
  would differ from your local install in ways nothing warns you about.)
- **Never point pm2's `cwd` at a real release path.** It must stay `current`.
- **Changing `cwd` requires `pm2 delete` + `pm2 start`.** `pm2 reload` silently
  ignores a changed `cwd` (verified). This is why the first cutover had downtime.
- **Use `mv -Tf`, not bare `ln -sfn`, to flip `current`.** `ln -sfn` unlinks then
  relinks — a real gap. `mv -T` uses `rename()`, which is atomic.
- **Don't delete a release that `current` points at**, or that pm2's saved dump
  references (`pm2 save` bakes in the resolved path).

---

## Troubleshooting

| Symptom | Cause |
|---|---|
| Deploy refuses, lists files | Dirty tree. Commit, or `ALLOW_DIRTY=1 ./deploy.sh`. |
| Health check fails | `pm2 logs sakhi`. Roll back via the pointer move above. |
| Deps behave differently than local | `pnpm-workspace.yaml` missing from the release → install scripts silently skipped. |
| `ChunkLoadError` in browser | Version skew. `deploymentId` should force a hard reload; check `DEPLOYMENT_VERSION` reached both build and pm2 env. |
| Deploy changed nothing | Deployed an old commit, or edits were never committed. Check `RELEASE_INFO`. |
| Disk filling | `KEEP_RELEASES` too high; each release is ~226MB of `.next` plus node_modules. |

### Known gaps

- **AI chat returns 402** if the Vercel AI Gateway account has no credit balance.
  Unrelated to deploys; it's a billing state.
- **`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` is not set.** Harmless today (no
  `'use server'` files). If Server Actions are ever added, set it in `shared/` —
  otherwise the two cluster workers generate different keys per build and throw
  "Failed to find Server Action" during rolling reloads.
- **Builds run on the production box.** Moving them to CI would remove the CPU
  contention entirely.
