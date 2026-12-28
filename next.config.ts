import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // app/lavador/route.ts reads this file at runtime, so it must ship with the function.
  outputFileTracingIncludes: { "/lavador": ["./lavador.html"] },
};

export default nextConfig;
