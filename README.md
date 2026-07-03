# Hitto プロトタイプ v1.1 — GitHub Pages 配布キット

これは**テスター配布用の、そのまま公開できる Next.js プロジェクト**です。GitHub にアップロードすると、GitHub Actions が自動でビルドして GitHub Pages（`https://<ユーザー名>.github.io/...`）に公開します。テスターにはその URL を送るだけで、インストール不要でブラウザから触れます。

R0課題#1〜#5を反映した R1ドラフト（`app/page.tsx`）が入っています。

---

## ⚠️ 最初に確認（重要）

- **アップロードするのは、この `prototype-web` フォルダの中身だけ**です。親フォルダ（`Hitto_v0`）の `docs/` などの社内資料は**含めないでください**（GitHub Pages は誰でも閲覧できる公開ページになります）。
- 公開されるのは UI プロトタイプのみ。**データはすべてブラウザ内（localStorage）に閉じ、サーバー送信はありません**。初期表示のサンプル3名は**架空のダミー**です。テスターの入力も各自のブラウザに残るだけで、他人には見えません。
- 無料の個人アカウントでは Pages は**公開（誰でもアクセス可・検索対象になりうる）**です。限定共有にしたい場合は末尾「補足」を参照。

---

## アップロードするファイル（この一式）

```
prototype-web/
├─ app/
│  ├─ layout.tsx
│  ├─ globals.css
│  └─ page.tsx          ← アプリ本体（R1ドラフト）
├─ public/
│  └─ .nojekyll         ← Pages で _next/ を配信させるための空ファイル（必須）
├─ .github/workflows/
│  └─ deploy.yml        ← 自動ビルド＆公開（GitHub Actions）
├─ next.config.js       ← 静的書き出し＋basePath自動判定
├─ package.json
├─ tsconfig.json
├─ tailwind.config.js
├─ postcss.config.js
├─ .gitignore
└─ README.md（このファイル）
```

> `node_modules/` `out/` `.next/` は**アップロード不要**（`.gitignore` 済み。GitHub 側で自動生成されます）。

---

## リンクを配布するまでの手順

### 手順A：GitHub のWeb画面だけで完結（Git操作に慣れていない場合の推奨）

1. **リポジトリを作成**
   GitHub にログイン →「New repository」。
   - リポジトリ名：例 `hitto-proto`（任意）。**Public** を選択。
   - 「Add a README」等はチェックしない（空で作成）。

2. **ファイルをアップロード**
   作成直後の画面の「uploading an existing file」→ この `prototype-web` フォルダの**中身をすべてドラッグ&ドロップ** → 「Commit changes」。
   - `.github` フォルダと `public/.nojekyll` は隠れ扱いになりがちなので、含まれているか確認（下の「アップロード確認」参照）。

3. **Pages を有効化**
   リポジトリの **Settings → Pages** →「Build and deployment」の **Source を「GitHub Actions」に変更**。

4. **ビルドを待つ**
   **Actions** タブを開くと「Deploy prototype to GitHub Pages」が走っています（初回2〜3分）。緑チェックになれば完了。

5. **URL を取得して配布**
   Settings → Pages の上部、または Actions の deploy ジョブに表示される URL が公開リンクです。
   - リポジトリ名が `hitto-proto` なら → `https://<ユーザー名>.github.io/hitto-proto/`
   - この URL をテスターへ送付。**スマホのブラウザ**で開けます。

### 手順B：Git コマンドで上げる場合

```bash
# prototype-web の中で
git init
git add .
git commit -m "Hitto prototype v1.1 (R1 draft)"
git branch -M main
git remote add origin https://github.com/<ユーザー名>/hitto-proto.git
git push -u origin main
```
その後、上の手順Aの「3. Pages を有効化」以降と同じ。

---

## URL のかたち（basePath は自動）

`next.config.js` がリポジトリ名から basePath を自動判定するので、**手で書き換える必要はありません**。

| リポジトリ名 | 公開URL |
|---|---|
| `hitto-proto`（プロジェクト） | `https://<ユーザー名>.github.io/hitto-proto/` |
| `<ユーザー名>.github.io`（ユーザーサイト） | `https://<ユーザー名>.github.io/`（ルート・最短） |

> 一番短い URL にしたいなら、リポジトリ名を `<ユーザー名>.github.io` にしてください（ユーザーごとに1つだけ持てます）。

---

## 更新のしかた（テスト中に直したくなったら）

`app/page.tsx` を更新して push（または Web画面で編集してコミット）するだけ。**push のたびに Actions が自動で再ビルド・再公開**します（数分後に反映）。テスターの URL は変わりません。

---

## うまく表示されないとき

- **文字だけでスタイルが当たらない** → `public/.nojekyll` が入っているか、Source が「GitHub Actions」になっているか確認。
- **404** → Actions が緑チェックか、URL 末尾のスラッシュ（`/hitto-proto/`）を確認。
- **Actions が赤** → Actions タブでログを開き、失敗ステップを確認（多くは package.json の取りこぼし）。

## ローカルで先に確認（任意）

```bash
npm install
npm run dev     # http://localhost:3000 で表示確認
npm run build   # out/ に静的HTMLが出ればビルドOK
```

## 補足：限定共有にしたい場合

無料アカウントの Pages は公開です。アクセスを絞りたい場合は、
- GitHub Team/Enterprise の **Private Pages**、または
- Vercel / Cloudflare Pages 等で**パスワード保護**付き公開、
を検討してください（本キットの `output: export` は Vercel/Cloudflare でもそのまま使えます）。
