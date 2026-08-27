// Defaults, overridable by deploy.sh (which exports these before `pm2 reload`)
// so the same config works from another checkout or box. On `pm2 resurrect` at
// boot no env is set and these fall back to the production values.
const DEPLOY_ROOT = process.env.DEPLOY_ROOT || "/home/hrushi-dev/deploys/sakhi";
const APP = process.env.APP || "sakhi";
const PORT = Number(process.env.PORT) || 3000;

module.exports = {
  apps: [
    {
      name: APP,
      // The symlink, never a real path. deploy.sh repoints it atomically and
      // pm2 re-resolves it on respawn, so new workers land on the new release
      // while draining workers keep serving the old one.
      cwd: `${DEPLOY_ROOT}/current`,
      // Call the next binary directly: cluster mode needs a node script,
      // not a pnpm wrapper, or PM2 falls back to fork mode.
      script: "node_modules/next/dist/bin/next",
      args: `start -p ${PORT}`,
      interpreter: "/home/hrushi-dev/.nvm/versions/node/v24.20.0/bin/node",

      // Cluster mode is what makes `pm2 reload` zero-downtime: PM2 brings a
      // new worker up and waits for it to bind before retiring the old one.
      exec_mode: "cluster",
      instances: 2,

      // NO build step here. The build runs in deploy.sh, before the reload.
      env: {
        NODE_ENV: "production",
        PORT,
        // deploy.sh exports this (the commit sha) before `pm2 reload`. Next
        // compares it against the client's to detect version skew and force a
        // hard reload instead of a broken client-side navigation.
        DEPLOYMENT_VERSION: process.env.DEPLOYMENT_VERSION || "",
      },

      max_memory_restart: "1G",
      // AI chat responses stream for a while; give drainers time to finish
      // instead of cutting them off mid-stream on reload.
      // Next.js docs recommend a 10-30s drain so in-flight requests and
      // after() callbacks finish. Streaming AI replies need the upper end.
      kill_timeout: 30000,
      listen_timeout: 30000,

      autorestart: true,
      restart_delay: 3000,
      merge_logs: true,
      time: true,
    },
  ],
};
