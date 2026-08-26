module.exports = {
  apps: [
    {
      name: "sakhi",
      cwd: "/home/hrushi-dev/projects/sakhi",
      // Call the next binary directly: cluster mode needs a node script,
      // not a pnpm wrapper, or PM2 falls back to fork mode.
      script: "node_modules/next/dist/bin/next",
      args: "start -p 3000",
      interpreter: "/home/hrushi-dev/.nvm/versions/node/v24.19.0/bin/node",

      // Cluster mode is what makes `pm2 reload` zero-downtime: PM2 brings a
      // new worker up and waits for it to bind before retiring the old one.
      exec_mode: "cluster",
      instances: 2,

      // NO build step here. The build runs in deploy.sh, before the reload.
      env: {
        NODE_ENV: "production",
        PORT: 3000,
      },

      max_memory_restart: "1G",
      // AI chat responses stream for a while; give drainers time to finish
      // instead of cutting them off mid-stream on reload.
      kill_timeout: 10000,
      listen_timeout: 30000,

      autorestart: true,
      restart_delay: 3000,
      merge_logs: true,
      time: true,
    },
  ],
};
