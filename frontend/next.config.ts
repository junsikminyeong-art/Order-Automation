import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 사내망 IP로 접속할 때 개발 서버가 스크립트를 막지 않도록 허용
  allowedDevOrigins: ["192.168.1.39", "192.168.*.*"],
};

export default nextConfig;
