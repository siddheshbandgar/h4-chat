import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  allowedDevOrigins: ["tunnel.reelads.pro", "100.72.139.43", "100.127.22.113"],
  reactStrictMode: false,

  // Version skew protection. Set to the deployed commit sha by deploy.sh.
  // Assets get ?dpl=<sha> and navigations send x-deployment-id; on a mismatch
  // Next does a hard reload rather than failing to fetch a chunk that the new
  // release no longer has.
  deploymentId: process.env.DEPLOYMENT_VERSION,
  experimental: {
    // Static-page workers. Next defaults this to os.cpus().length - 1, which
    // ignores CPU affinity, so deploy.sh's `taskset` alone would still spawn 3
    // worker processes onto 2 cores. Pin it to match BUILD_CPUS to save the
    // memory of the extra worker. (Turbopack's Rust pool reads
    // availableParallelism(), which *does* honour taskset, so it needs no knob.)
    cpus: 2,
  },
};

export default nextConfig;
