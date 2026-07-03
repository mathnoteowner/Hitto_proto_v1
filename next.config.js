/**
 * GitHub Pages 向け静的書き出し設定。
 * basePath はビルド時に GITHUB_REPOSITORY（Actions が自動でセット。値は "owner/repo"）から
 * 自動判定するので、リポジトリ名を手で書く必要はない。
 *   - ユーザーサイト（<name>.github.io）      → basePath なし（ルート配信）
 *   - プロジェクトリポジトリ（例 hitto-proto） → basePath = "/hitto-proto"
 *   - ローカル開発（NODE_ENV!=production）      → basePath なし
 */
const isProd = process.env.NODE_ENV === "production";
const repo = (process.env.GITHUB_REPOSITORY || "").split("/")[1] || "";
const isUserSite = repo.endsWith(".github.io");
const basePath = isProd && repo && !isUserSite ? `/${repo}` : "";

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "export", // out/ に静的HTMLを書き出す（サーバー不要）
  images: { unoptimized: true }, // 画像最適化サーバーが無いので無効化
  basePath,
  assetPrefix: basePath || undefined,
  trailingSlash: true, // Pages のディレクトリ配信と相性を良くする
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
};

module.exports = nextConfig;
