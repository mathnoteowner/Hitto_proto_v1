"use client";

/**
 * Hitto v1.0 — 「陰キャのための自分専用・名前カンニングシート」
 *
 * 設計メモ:
 * - コンセプト: 繋がらない・送らない・見られない。記録は端末内で完結するローカルUI
 * - 画面遷移は AppView を単一のステートマシンとして管理(ENTRY → LOGIN → HOME ⇄ 各画面)
 * - records: EncounterRecord[] が唯一のデータソース。インポートされた名簿も同じ型に正規化して
 *   追記する(「名簿の人」も「会った人」も同じ箱 = あとから特徴を追記する体験が自然に成立する)
 * - のぞき見防止: HOME のカードは「名前・場所/コミュニティ・日付」のホワイトリスト表示のみ。
 *   特徴タグ・メモ・話題は EDIT_CARD を開くまで一切描画しない(伏せロック)。
 *   タグ絞り込みチップも標準では畳んでおき、ユーザー操作でのみ展開する
 * - 特徴タグは固定配置のチップグリッド(モジュールスコープ定数)。頻度による並べ替えは
 *   行わない = 位置を体で覚えて画面を見ずに打てるようにするための意図的な仕様
 * - フォームは編集用シャドウ型として実データから分離。保存時に normalize() で空文字 → undefined
 * - 一覧の並び順は「ピン留め(isImportant)→ 出会った日の降順 → 作成日時の降順」
 * - 初期データの日時は固定文字列(ハイドレーション不一致防止。todayString() はイベント時のみ実行)
 * - 永続化: records は localStorage(hitto.records.v1)へ自動保存。読み込みはマウント後に行い、
 *   型ガードで検証してから採用する(壊れたデータでクラッシュしない)。初期描画は決定的 = SSR安全
 * - 破壊的操作の保護: 未保存変更の破棄確認(+ beforeunload) / 削除のUndoトースト / 復元は置換前に確認
 * - 顔写真: 端末のフォルダから選んだ画像を、端末内で正方形160pxのJPEG(Data URL)へ縮小して保存する。
 *   外部送信なし。のぞき見防止のため一覧での写真表示は設定でオプトイン(既定OFF = ただの名前リスト)
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import {
  AtSign,
  Briefcase,
  Building2,
  Calendar,
  Camera,
  ChevronLeft,
  Download,
  EyeOff,
  FileDown,
  FileUp,
  Globe,
  ImagePlus,
  Info,
  Lock,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  Plus,
  RotateCcw,
  Search,
  SearchX,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Star,
  StickyNote,
  Tag,
  Trash2,
  User,
  UserPlus,
  Users,
  X,
} from "lucide-react";

/* ================================================================
 * 1. 型定義
 * ============================================================== */

/** SNSリンク(カンニング用の参照先。表示はEDIT画面のみ) */
interface SocialLink {
  platform: "X" | "Instagram" | "LinkedIn" | "Other";
  url: string;
}

type SocialPlatform = SocialLink["platform"];

/**
 * 出会いの記録(およびインポートされた名簿データ)。1つ以上の項目が入力されていれば保存可能。
 * 注: photoUrl / job / city / birthday は新スキーマに合わせて廃止
 * (相手の撮影はコンセプト上のタブー。場所の概念は context に統合)。
 * memo は要件 2.1 で「リスト上で隠す対象」として明示されているため保持する。
 */
interface EncounterRecord {
  id: string;
  name?: string;
  /** 顔写真。端末内で縮小生成した JPEG の Data URL(外部送信はしない) */
  photoData?: string;
  /** 出会った場所や所属コミュニティ名 */
  context?: string;
  organization?: string;
  socialLinks: SocialLink[];
  /** 特徴タグ(固定チップグリッドからトグル入力) */
  tags: string[];
  /** 次に会った時に聞くこと(話題の弾倉) */
  nextTopic?: string;
  memo?: string;
  /** 要フォローアップのピン留めフラグ(未設定は false として扱う) */
  isImportant?: boolean;
  metAt: string; // YYYY-MM-DD(初期値は作成日。後から編集可能)
  createdAt: string; // ISO 8601
}

/** 画面遷移を表すステートマシンの状態(R1改善#5: VIEW_CARD=読み取り専用カンニングビューを追加) */
type AppView = "ENTRY" | "LOGIN" | "HOME" | "VIEW_CARD" | "ADD_CARD" | "EDIT_CARD" | "SETTINGS";

/** フォーム編集中の一時状態(保存時に EncounterRecord へ正規化する) */
interface EncounterFormState {
  name: string;
  photoData: string;
  context: string;
  organization: string;
  nextTopic: string;
  memo: string;
  socialLinks: SocialLink[];
  tags: string[];
  metAt: string;
}

/** トーストのアクション(削除のUndoなど) */
interface ToastAction {
  label: string;
  onClick: () => void;
}

/** トーストの表示状態 */
interface ToastState {
  message: string;
  action?: ToastAction;
}

/* ================================================================
 * 2. 定数・ユーティリティ
 * ============================================================== */

const INPUT_CLASS =
  "w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm text-gray-800 placeholder:text-gray-300 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

/**
 * 特徴タグの固定チップグリッド定義。
 * 重要: 並び順・配置は不変とする(使用頻度で並べ替えない)。
 * テンキーと同じく位置の固定が筋肉記憶を生み、「画面を見ずに打つ」を可能にするため。
 */
const FEATURE_TAG_CATEGORIES: readonly { label: string; tags: readonly string[] }[] = [
  { label: "顔・髪", tags: ["メガネ", "マスク", "金髪", "ヒゲ", "短髪", "帽子"] },
  { label: "服・体", tags: ["スーツ", "私服", "赤い服", "黒い服", "背が高い", "小柄"] },
  {
    label: "印象・他",
    tags: ["声大きい", "よく笑う", "落ち着いている", "物静か", "エンジニア", "デザイナー"],
  },
];

/** プリセットタグの平坦リスト(カスタムタグ判定用) */
const PRESET_TAGS: readonly string[] = FEATURE_TAG_CATEGORIES.flatMap((category) => [
  ...category.tags,
]);

/** SNSプラットフォームの選択肢(select の描画順) */
const SOCIAL_PLATFORMS: readonly SocialPlatform[] = ["X", "Instagram", "LinkedIn", "Other"];

/**
 * プラットフォーム → 表示メタ情報。
 * 注: lucide-react v1 系ではブランドアイコンが削除済みのため、汎用アイコンで代替している。
 */
const PLATFORM_META: Record<SocialPlatform, { label: string; Icon: LucideIcon }> = {
  X: { label: "X", Icon: AtSign },
  Instagram: { label: "Instagram", Icon: Camera },
  LinkedIn: { label: "LinkedIn", Icon: Briefcase },
  Other: { label: "リンク", Icon: Globe },
};

/** crypto.randomUUID が使えない環境向けのフォールバック付き ID 生成 */
const generateId = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

/** 今日の日付を YYYY-MM-DD で返す(イベントハンドラ内でのみ呼ぶこと) */
const todayString = (): string => {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
};

/** YYYY-MM-DD → 「2026年5月20日」 */
const formatDateJa = (isoDate: string): string => {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const [year, month, day] = parts;
  return `${year}年${Number(month)}月${Number(day)}日`;
};

/** 空文字を undefined に正規化する(保存時のクレンジング) */
const normalize = (value: string): string | undefined => {
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
};

/** スキーム未指定のURLに https:// を補完する(空文字はそのまま) */
const normalizeUrl = (raw: string): string => {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
};

/** URLが空のリンクを除外し、スキームを正規化する */
const sanitizeSocialLinks = (links: SocialLink[]): SocialLink[] =>
  links
    .map((link) => ({ platform: link.platform, url: normalizeUrl(link.url) }))
    .filter((link) => link.url !== "");

/** 外部サイトへの遷移。http(s) 以外のスキームは開かない(javascript: 等の混入対策) */
const openExternalLink = (url: string): void => {
  if (!/^https?:\/\//i.test(url)) {
    window.alert("http(s) 以外のリンクは開けません。");
    return;
  }
  const confirmed = window.confirm(`外部サイトへ移動します。\n${url}`);
  if (!confirmed) return;
  window.open(url, "_blank", "noopener,noreferrer");
};

/**
 * 検索用正規化(R1改善#4)。
 * NFKC(全角半角) + 小文字化(大文字小文字) + カタカナ→ひらがな折り畳み(かな種のゆらぎ)。
 * NFKCが半角カナを全角カナへ寄せるため、折り畳みは半角カナ入力にも効く。長音「ー」はそのまま。
 */
const toSearchable = (value: string): string =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60));

/* --- 顔写真の取り込み(端末内で完結。アップロードは存在しない) --- */

/** アバター写真の一辺(px)。表示は最大56pxなので Retina を考慮した2〜3倍を確保 */
const AVATAR_PHOTO_SIZE = 160;

/** File → HTMLImageElement(オブジェクトURLは読み込み完了後に必ず解放する) */
const loadImageFromFile = (file: File): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = document.createElement("img");
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("画像の読み込みに失敗しました"));
    };
    image.src = objectUrl;
  });

/**
 * フォルダから選んだ画像を「中央の正方形で切り抜き → 160px に縮小 → JPEG の Data URL」へ変換する。
 * localStorage に保存するため、1枚あたり数KB〜十数KBに収まるサイズへ必ず落とす。
 * 失敗時は null(呼び出し側でトースト通知する)。
 */
const fileToAvatarDataUrl = async (file: File): Promise<string | null> => {
  try {
    const image = await loadImageFromFile(file);
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    if (side === 0) return null;
    const sourceX = (image.naturalWidth - side) / 2;
    const sourceY = (image.naturalHeight - side) / 2;
    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_PHOTO_SIZE;
    canvas.height = AVATAR_PHOTO_SIZE;
    const context = canvas.getContext("2d");
    if (context === null) return null;
    context.fillStyle = "#ffffff"; // 透過PNG対策(JPEG化で黒くならないように)
    context.fillRect(0, 0, AVATAR_PHOTO_SIZE, AVATAR_PHOTO_SIZE);
    context.drawImage(
      image,
      sourceX,
      sourceY,
      side,
      side,
      0,
      0,
      AVATAR_PHOTO_SIZE,
      AVATAR_PHOTO_SIZE,
    );
    return canvas.toDataURL("image/jpeg", 0.85);
  } catch {
    return null;
  }
};

/** 空のフォーム状態を作る */
const createEmptyForm = (metAt: string): EncounterFormState => ({
  name: "",
  photoData: "",
  context: "",
  organization: "",
  nextTopic: "",
  memo: "",
  socialLinks: [],
  tags: [],
  metAt,
});

/** 既存レコード → 編集フォームへの変換 */
const recordToForm = (record: EncounterRecord): EncounterFormState => ({
  name: record.name ?? "",
  photoData: record.photoData ?? "",
  context: record.context ?? "",
  organization: record.organization ?? "",
  nextTopic: record.nextTopic ?? "",
  memo: record.memo ?? "",
  socialLinks: record.socialLinks.map((link) => ({ ...link })),
  tags: [...record.tags],
  metAt: record.metAt,
});

/** いずれか1つの項目が入力されていれば保存できる(metAt は常に値があるため対象外) */
const isFormSavable = (form: EncounterFormState): boolean => {
  const textFields = [form.name, form.context, form.organization, form.nextTopic, form.memo];
  return (
    textFields.some((value) => value.trim() !== "") ||
    form.tags.length > 0 ||
    sanitizeSocialLinks(form.socialLinks).length > 0
  );
};

/** 作成日時(createdAt)が最も新しいレコードを返す。連続入力時のコンテキスト引き継ぎに使用 */
const getLatestRecord = (list: EncounterRecord[]): EncounterRecord | undefined => {
  let latest: EncounterRecord | undefined;
  let latestTime = Number.NEGATIVE_INFINITY;
  for (const record of list) {
    const time = Date.parse(record.createdAt);
    if (!Number.isNaN(time) && time > latestTime) {
      latestTime = time;
      latest = record;
    }
  }
  return latest;
};

/* --- ローカル永続化(完全ローカル原則: 保存先はこの端末の localStorage のみ) --- */

const STORAGE_KEY_RECORDS = "hitto.records.v1";
const STORAGE_KEY_ONBOARDED = "hitto.onboarded.v1";
const STORAGE_KEY_SHOW_PHOTOS = "hitto.showListPhotos.v1";

const isSocialLink = (value: unknown): value is SocialLink => {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    (candidate.platform === "X" ||
      candidate.platform === "Instagram" ||
      candidate.platform === "LinkedIn" ||
      candidate.platform === "Other") &&
    typeof candidate.url === "string"
  );
};

/** 保存データの型ガード(壊れたJSONや古い形式でクラッシュさせないための防御) */
const isEncounterRecord = (value: unknown): value is EncounterRecord => {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  const optionalString = (field: unknown): boolean =>
    field === undefined || typeof field === "string";
  return (
    typeof candidate.id === "string" &&
    typeof candidate.metAt === "string" &&
    typeof candidate.createdAt === "string" &&
    Array.isArray(candidate.tags) &&
    candidate.tags.every((tag) => typeof tag === "string") &&
    Array.isArray(candidate.socialLinks) &&
    candidate.socialLinks.every(isSocialLink) &&
    optionalString(candidate.name) &&
    optionalString(candidate.photoData) &&
    optionalString(candidate.context) &&
    optionalString(candidate.organization) &&
    optionalString(candidate.nextTopic) &&
    optionalString(candidate.memo) &&
    (candidate.isImportant === undefined || typeof candidate.isImportant === "boolean")
  );
};

/** JSON文字列 → 検証済みレコード配列(失敗時は null) */
const parseRecords = (raw: string): EncounterRecord[] | null => {
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return null;
    if (!data.every(isEncounterRecord)) return null;
    return data;
  } catch {
    return null;
  }
};

const loadRecordsFromStorage = (): EncounterRecord[] | null => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_RECORDS);
    if (raw === null) return null;
    return parseRecords(raw);
  } catch {
    return null;
  }
};

const saveRecordsToStorage = (records: EncounterRecord[]): void => {
  try {
    window.localStorage.setItem(STORAGE_KEY_RECORDS, JSON.stringify(records));
  } catch (error) {
    // 容量超過やプライベートモード等。アプリは継続する(メモリ上のデータは生きている)
    console.error("Hitto: ローカル保存に失敗しました", error);
  }
};

/* ================================================================
 * 3. 初期データ(Zero-Shot Data Injection)
 * ============================================================== */

/** 初期デモデータ3件(タグ・日付・所属がすべて異なる) */
const INITIAL_RECORDS: EncounterRecord[] = [
  {
    id: "seed-0001",
    name: "田中 美咲",
    context: "渋谷のスタートアップ交流会",
    organization: "株式会社スマートリンク",
    socialLinks: [
      { platform: "X", url: "https://x.com/misaki_pm" },
      { platform: "Instagram", url: "https://www.instagram.com/misaki.tanaka" },
    ],
    tags: ["金髪", "よく笑う", "PM"],
    nextTopic: "PMコミュニティの紹介をお願いする",
    memo: "SaaSの新規事業を担当中。コーヒーが好きで、奥渋のカフェに詳しい。",
    isImportant: false,
    metAt: "2026-05-20",
    createdAt: "2026-05-20T21:30:00+09:00",
  },
  {
    id: "seed-0002",
    name: "佐藤 健太郎",
    context: "AIカンファレンス2026の懇親会",
    organization: "関西工科大学",
    socialLinks: [{ platform: "LinkedIn", url: "https://www.linkedin.com/in/kentaro-sato-ml" }],
    tags: ["メガネ", "落ち着いている", "エンジニア"],
    nextTopic: "共著論文のPDFを送ってもらうお礼を伝える",
    memo: "登壇内容(軽量LLMの蒸留)が面白かった。",
    isImportant: true, // フォロー待ち。metAt が古くてもピン留めで最上部に表示される
    metAt: "2026-04-12",
    createdAt: "2026-04-12T21:05:00+09:00",
  },
  {
    id: "seed-0003",
    name: "山本 由紀",
    context: "友人の誕生日会(福岡)",
    socialLinks: [
      { platform: "Instagram", url: "https://www.instagram.com/yuki_illust" },
      { platform: "Other", url: "https://yukiyamamoto.example.com" },
    ],
    tags: ["物静か", "イラストレーター"],
    memo: "やわらかいタッチの似顔絵が得意。アイコン制作を相談できるかも。",
    metAt: "2026-03-08",
    createdAt: "2026-03-09T10:12:00+09:00",
  },
];

/**
 * (テスト用)ROM専名簿のダミーペイロード。
 * 本番では「主催者の名簿URL → fetch → この形に正規化」となる想定で、
 * 差し替え箇所をこの定数1つに集約している。名前と context のみ = 主催者が公開するのは最小情報。
 */
const ROSTER_IMPORT_SAMPLE: readonly { name: string; context: string }[] = [
  { name: "伊藤 大輔", context: "東京もくもく会 #42(名簿)" },
  { name: "小林 真央", context: "東京もくもく会 #42(名簿)" },
  { name: "渡辺 颯太", context: "東京もくもく会 #42(名簿)" },
];

/* ================================================================
 * 4. UIプリミティブ
 * ============================================================== */

/**
 * アバター。photo(Data URL)があれば顔写真、なければイニシャルを表示する。
 * 読み込み失敗時はそのURLを記憶してイニシャルへフォールバックする。
 */
function Avatar({ name, photo, size = "md" }: { name?: string; photo?: string; size?: "md" | "lg" }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const initial = (name ?? "").trim().charAt(0) || "?";
  const dims = size === "lg" ? "h-14 w-14" : "h-11 w-11";
  const textSize = size === "lg" ? "text-lg" : "text-base";
  const showPhoto = photo !== undefined && photo !== "" && photo !== failedSrc;

  if (showPhoto) {
    return (
      <img
        src={photo}
        alt=""
        aria-hidden="true"
        onError={() => setFailedSrc(photo)}
        className={`shrink-0 rounded-full bg-blue-50 object-cover ${dims}`}
      />
    );
  }
  return (
    <div
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full bg-blue-50 font-semibold text-blue-500 ${dims} ${textSize}`}
    >
      {initial}
    </div>
  );
}

/** タグ絞り込み用のチップ */
function FilterChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${
        active
          ? "bg-blue-500 text-white shadow-sm"
          : "border border-gray-200 bg-white text-gray-500 hover:border-blue-300 hover:text-blue-500"
      }`}
    >
      {label}
    </button>
  );
}

/** 美しい空の画面(アイコン+優しいテキスト) */
function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-16 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-blue-50 text-blue-400">
        {icon}
      </div>
      <p className="mt-4 text-sm font-semibold text-gray-700">{title}</p>
      <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-gray-400">
        {description}
      </p>
      {action !== undefined && <div className="mt-5">{action}</div>}
    </div>
  );
}

/** 戻るボタン付きの画面ヘッダー */
function ScreenHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <header className="sticky top-0 z-10 border-b border-gray-100 bg-gray-50/90 backdrop-blur">
      <div className="flex h-14 items-center gap-1 px-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="戻る"
          className="flex h-10 w-10 items-center justify-center rounded-full text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <h1 className="text-base font-bold text-gray-800">{title}</h1>
      </div>
    </header>
  );
}

/** ラベル+アイコン付きのフォーム項目 */
function FormField({
  label,
  icon,
  children,
}: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-gray-500">
        <span className="text-blue-400">{icon}</span>
        {label}
      </span>
      {children}
    </label>
  );
}

/** フォームの白カードセクション */
function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="bg-white shadow-sm border border-gray-100 rounded-2xl p-4">
      <h2 className="mb-3 text-xs font-semibold text-gray-400">{title}</h2>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

/** SNSリンクをアイコン付きチップとして表示する行(タップで確認 → 別タブ) */
function SocialLinksRow({ links }: { links: SocialLink[] }) {
  if (links.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {links.map((link, index) => {
        const { label, Icon } = PLATFORM_META[link.platform];
        return (
          <button
            key={`${link.platform}-${index}`}
            type="button"
            onClick={() => openExternalLink(link.url)}
            title={link.url}
            className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-500 transition hover:border-blue-300 hover:text-blue-500"
          >
            <Icon className="h-3 w-3" />
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** SNSリンクの編集リスト(プラットフォーム選択+URL入力+削除) */
function SocialLinksEditor({
  links,
  onChange,
}: {
  links: SocialLink[];
  onChange: (next: SocialLink[]) => void;
}) {
  const updateAt = (index: number, patch: Partial<SocialLink>): void => {
    onChange(links.map((link, i) => (i === index ? { ...link, ...patch } : link)));
  };

  return (
    <div className="space-y-2">
      {links.map((link, index) => (
        <div key={index} className="flex gap-2">
          <select
            value={link.platform}
            onChange={(event) => {
              const value = event.target.value;
              const platform = SOCIAL_PLATFORMS.find((p) => p === value) ?? "Other";
              updateAt(index, { platform });
            }}
            aria-label="プラットフォーム"
            className="w-[110px] shrink-0 rounded-xl border border-gray-200 bg-white px-2 py-2.5 text-xs text-gray-700 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
          >
            {SOCIAL_PLATFORMS.map((platform) => (
              <option key={platform} value={platform}>
                {PLATFORM_META[platform].label}
              </option>
            ))}
          </select>
          <input
            value={link.url}
            onChange={(event) => updateAt(index, { url: event.target.value })}
            placeholder="https://..."
            inputMode="url"
            className={INPUT_CLASS}
          />
          <button
            type="button"
            onClick={() => onChange(links.filter((_, i) => i !== index))}
            aria-label="このリンクを削除"
            className="flex w-9 shrink-0 items-center justify-center rounded-xl text-gray-300 transition hover:bg-red-50 hover:text-red-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}

      <button
        type="button"
        onClick={() => onChange([...links, { platform: "X", url: "" }])}
        className="inline-flex items-center gap-1 rounded-full border border-blue-100 bg-blue-50/60 py-1.5 pl-2 pr-3 text-[11px] font-medium text-blue-500 transition hover:border-blue-300 hover:bg-blue-50"
      >
        <Plus className="h-3 w-3" />
        リンクを追加
      </button>
    </div>
  );
}

/** 画面下部のトースト通知(表示制御は HittoApp が一元管理。action 付きで Undo に対応) */
function ToastBanner({ message, action }: { message: string; action?: ToastAction }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed bottom-24 left-1/2 z-50 w-full max-w-[400px] -translate-x-1/2 px-5"
    >
      <div
        className={`pointer-events-auto mx-auto flex w-fit items-center gap-3 rounded-full bg-gray-900/90 py-2 pl-4 text-xs font-medium text-white shadow-lg backdrop-blur ${
          action !== undefined ? "pr-2" : "pr-4"
        }`}
      >
        <span>{message}</span>
        {action !== undefined && (
          <button
            type="button"
            onClick={action.onClick}
            className="rounded-full bg-white/15 px-3 py-1 font-semibold text-blue-200 transition hover:bg-white/25"
          >
            {action.label}
          </button>
        )}
      </div>
    </div>
  );
}

/* ================================================================
 * 5. 機能コンポーネント
 * ============================================================== */

/**
 * 特徴タグの固定チップグリッド。
 * 配置は FEATURE_TAG_CATEGORIES の定義順に完全固定(筋肉記憶でブラインド操作するため)。
 */
function FeatureTagGrid({
  selected,
  onToggle,
}: {
  selected: string[];
  onToggle: (tag: string) => void;
}) {
  return (
    <div className="space-y-3">
      {FEATURE_TAG_CATEGORIES.map((category) => (
        <div key={category.label}>
          <p className="mb-1.5 text-[11px] font-medium text-gray-400">【{category.label}】</p>
          <div className="grid grid-cols-3 gap-1.5">
            {category.tags.map((tag) => {
              const active = selected.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => onToggle(tag)}
                  aria-pressed={active}
                  className={`rounded-xl px-1 py-2.5 text-xs font-medium transition active:scale-95 ${
                    active
                      ? "bg-blue-500 text-white shadow-sm"
                      : "border border-gray-200 bg-white text-gray-600 hover:border-blue-300"
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * 一覧に並ぶカード(のぞき見防止仕様)。
 * 表示は「名前・場所/コミュニティ・出会った日」のホワイトリストのみ。
 * 特徴タグ・メモ・話題は EDIT_CARD を開くまで描画自体を行わない(伏せロック)。
 */
function RecordCard({
  record,
  showPhoto,
  onClick,
  onToggleImportant,
}: {
  record: EncounterRecord;
  /** のぞき見防止のため既定は false(イニシャル表示)。設定でオプトイン */
  showPhoto: boolean;
  onClick: () => void;
  onToggleImportant: () => void;
}) {
  const isImportant = record.isImportant === true;

  return (
    // ボタンのネストを避けるため、カード枠は div とし「本体」「スター」を兄弟ボタンで並べる
    <div className="relative w-full bg-white shadow-sm border border-gray-100 rounded-2xl transition hover:border-blue-200 hover:shadow">
      <button
        type="button"
        onClick={onClick}
        className="w-full rounded-2xl p-4 pr-11 text-left transition active:scale-[0.99]"
      >
        <div className="flex items-center gap-3">
          <Avatar name={record.name} photo={showPhoto ? record.photoData : undefined} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-gray-800">
              {record.name ?? "名前未設定"}
            </p>
            <div className="mt-1.5 space-y-1">
              {record.context !== undefined && (
                <p className="flex items-center gap-1.5 text-xs text-gray-400">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                  <span className="line-clamp-1">{record.context}</span>
                </p>
              )}
              <p className="flex items-center gap-1.5 text-xs text-gray-400">
                <Calendar className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                {formatDateJa(record.metAt)}
                {/* 伏せロックの可視化: 詳細は開くまで見えないことを小さな錠前で示す */}
                <Lock aria-hidden="true" className="ml-auto h-3 w-3 shrink-0 text-gray-200" />
              </p>
            </div>
          </div>
        </div>
      </button>

      {/* 要フォローアップのピン留めトグル(ON はステータス色のアンバーで状態を区別) */}
      <button
        type="button"
        onClick={onToggleImportant}
        aria-label={isImportant ? "要フォローアップを解除" : "要フォローアップに設定"}
        aria-pressed={isImportant}
        className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-amber-50 active:scale-90"
      >
        <Star
          className={`h-[18px] w-[18px] transition ${
            isImportant ? "fill-amber-400 text-amber-400" : "text-gray-300 hover:text-amber-300"
          }`}
        />
      </button>
    </div>
  );
}

/**
 * カンニングビュー(R1改善#5): カードを開いた時にまず出る「読むための」画面。
 * 再会直前ジョブ(J2/J3)に最適化し、弾倉 → 特徴タグ → メモ を上部に集約する(入力UIなし)。
 * 編集は下部の固定ボタンからフォーム(EDIT_CARD)へ。
 */
function CheatSheetView({
  record,
  onBack,
  onEdit,
  onToggleImportant,
}: {
  record: EncounterRecord;
  onBack: () => void;
  onEdit: () => void;
  onToggleImportant: () => void;
}) {
  const isImportant = record.isImportant === true;

  return (
    <div className="min-h-dvh">
      <ScreenHeader title="カンニングシート" onBack={onBack} />

      <div className="space-y-4 px-5 pb-32 pt-4">
        {/* 人物ヘッダ(名前・所属・場所・日付・ピン) */}
        <section className="relative bg-white shadow-sm border border-gray-100 rounded-2xl p-4">
          <div className="flex items-center gap-3 pr-9">
            <Avatar name={record.name} photo={record.photoData} size="lg" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-bold text-gray-800">
                {record.name ?? "名前未設定"}
              </p>
              {record.organization !== undefined && (
                <p className="mt-0.5 truncate text-xs text-gray-400">{record.organization}</p>
              )}
              <div className="mt-1.5 space-y-1">
                {record.context !== undefined && (
                  <p className="flex items-center gap-1.5 text-xs text-gray-400">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                    <span className="line-clamp-1">{record.context}</span>
                  </p>
                )}
                <p className="flex items-center gap-1.5 text-xs text-gray-400">
                  <Calendar className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                  {formatDateJa(record.metAt)}
                </p>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleImportant}
            aria-label={isImportant ? "要フォローアップを解除" : "要フォローアップに設定"}
            aria-pressed={isImportant}
            className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-amber-50 active:scale-90"
          >
            <Star
              className={`h-[18px] w-[18px] transition ${
                isImportant ? "fill-amber-400 text-amber-400" : "text-gray-300 hover:text-amber-300"
              }`}
            />
          </button>
        </section>

        {/* 弾倉(最重要・青アクセント)。未設定でも枠を出して編集を誘導する */}
        <section className="rounded-2xl border border-blue-100 bg-blue-50/50 p-4 shadow-sm">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-blue-600">
            <MessageCircle className="h-3.5 w-3.5" />
            次に聞くこと(話題の弾倉)
          </p>
          {record.nextTopic !== undefined ? (
            <p className="mt-2 text-sm font-semibold leading-relaxed text-blue-700">
              {record.nextTopic}
            </p>
          ) : (
            <p className="mt-2 text-xs leading-relaxed text-blue-300">
              未設定です。編集で一言書いておくと、次に会う直前ここに出ます。
            </p>
          )}
        </section>

        {/* 特徴タグ(選択済みのみを読み取り表示) */}
        {record.tags.length > 0 && (
          <section className="bg-white shadow-sm border border-gray-100 rounded-2xl p-4">
            <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-gray-400">
              <Tag className="h-3.5 w-3.5 text-blue-400" />
              特徴タグ
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {record.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-600"
                >
                  #{tag}
                </span>
              ))}
            </div>
          </section>
        )}

        {/* メモ */}
        {record.memo !== undefined && (
          <section className="bg-white shadow-sm border border-gray-100 rounded-2xl p-4">
            <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-gray-400">
              <StickyNote className="h-3.5 w-3.5 text-blue-400" />
              メモ
            </h2>
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-700">
              {record.memo}
            </p>
          </section>
        )}

        {/* SNSリンク(確認つき外部遷移は既存挙動のまま) */}
        {record.socialLinks.length > 0 && (
          <section className="bg-white shadow-sm border border-gray-100 rounded-2xl p-4">
            <h2 className="mb-3 text-xs font-semibold text-gray-400">SNSリンク</h2>
            <SocialLinksRow links={record.socialLinks} />
          </section>
        )}
      </div>

      {/* 編集への固定導線 */}
      <div className="fixed bottom-0 left-1/2 z-10 w-full max-w-[400px] -translate-x-1/2 border-t border-gray-100 bg-gray-50/90 px-5 pb-5 pt-3 backdrop-blur">
        <button
          type="button"
          onClick={onEdit}
          className="w-full rounded-2xl border border-gray-200 bg-white py-3.5 text-sm font-semibold text-gray-700 shadow-sm transition hover:border-blue-300 hover:text-blue-600"
        >
          このカードを編集
        </button>
      </div>
    </div>
  );
}

/** 追加・編集を1つで担うカード入力フォーム */
interface CardFormProps {
  mode: "add" | "edit";
  form: EncounterFormState;
  onChange: (next: EncounterFormState) => void;
  onSave: () => void;
  onBack: () => void;
  onDelete?: () => void;
  /** 写真読み込み失敗などの通知(HittoApp のトーストへ委譲) */
  onNotify: (message: string) => void;
  /** 直近カードの場所の引き継ぎ提案(ADDのみ。R1改善#2/#3: 無言プリフィルではなくタップで採用) */
  suggestedContext?: string;
}

function CardForm({
  mode,
  form,
  onChange,
  onSave,
  onBack,
  onDelete,
  onNotify,
  suggestedContext,
}: CardFormProps) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const savable = isFormSavable(form);

  /** 開いた時点のスナップショット。差分があれば「未保存の変更あり」と判定する */
  const [baseline] = useState<string>(() => JSON.stringify(form));
  const isDirty = JSON.stringify(form) !== baseline;

  /** 未保存の変更がある状態でのタブ閉じ/リロードに警告を出す */
  useEffect(() => {
    if (!isDirty) return;
    const handler = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  /** 戻る操作: 未保存の変更があれば破棄してよいか確認する */
  const handleBack = (): void => {
    if (isDirty && !window.confirm("編集中の内容を破棄しますか？")) return;
    onBack();
  };

  /* --- 顔写真の取り込み(フォルダから選択 → 端末内で縮小 → フォームへ反映) --- */
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [isProcessingPhoto, setIsProcessingPhoto] = useState(false);

  const handlePhotoSelected = (file: File): void => {
    if (!file.type.startsWith("image/")) {
      onNotify("画像ファイルを選択してください");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      onNotify("ファイルが大きすぎます(20MBまで)");
      return;
    }
    setIsProcessingPhoto(true);
    void fileToAvatarDataUrl(file)
      .then((dataUrl) => {
        setIsProcessingPhoto(false);
        if (dataUrl === null) {
          onNotify("画像を読み込めませんでした");
          return;
        }
        update({ photoData: dataUrl });
      })
      .catch(() => {
        setIsProcessingPhoto(false);
        onNotify("画像を読み込めませんでした");
      });
  };

  /** 部分更新ヘルパー。strict での keyof 推論を避け、常にオブジェクトスプレッドで更新する */
  const update = (patch: Partial<EncounterFormState>): void => {
    onChange({ ...form, ...patch });
  };

  /** 特徴タグのトグル(追加 ⇄ 削除) */
  const toggleTag = (tag: string): void => {
    update({
      tags: form.tags.includes(tag)
        ? form.tags.filter((value) => value !== tag)
        : [...form.tags, tag],
    });
  };

  /** プリセットにないタグ(名簿や旧データ由来)はグリッド外で個別表示する */
  const customTags = form.tags.filter((tag) => !PRESET_TAGS.includes(tag));

  return (
    <div className="min-h-dvh">
      <ScreenHeader title={mode === "add" ? "出会いを記録" : "カードを編集"} onBack={handleBack} />

      <div className="space-y-4 px-5 pb-36 pt-4">
        {/* R1改善(課題#1): クイック記録ゾーン = 名前 → 特徴グリッド → 弾倉 をファーストビューに収める。
            写真・所属・日付・場所は「詳細」として下方へ。グリッド内の配置(3カテゴリ×3列)は不変(DP2) */}
        <FormSection title="基本情報">
          <FormField label="名前" icon={<User className="h-3.5 w-3.5" />}>
            <input
              value={form.name}
              onChange={(event) => update({ name: event.target.value })}
              placeholder="例: 田中 美咲(わからなければ空欄でOK)"
              className={INPUT_CLASS}
            />
          </FormField>
        </FormSection>

        <FormSection title="特徴タグ(タップで切り替え)">
          <FeatureTagGrid selected={form.tags} onToggle={toggleTag} />

          {customTags.length > 0 && (
            <div>
              <p className="mb-1.5 text-[11px] font-medium text-gray-400">その他のタグ</p>
              <div className="flex flex-wrap gap-1.5">
                {customTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    aria-label={`タグ「${tag}」を外す`}
                    className="inline-flex items-center gap-1 rounded-full bg-blue-50 py-1 pl-2.5 pr-1.5 text-[11px] font-medium text-blue-600 transition hover:bg-blue-100"
                  >
                    #{tag}
                    <X className="h-3 w-3" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </FormSection>

        {/* 話題の弾倉: 青のアクセントカードで最も目立たせる(DP4は色の卓越で担保・最上部固定は要求しない) */}
        <section className="rounded-2xl border border-blue-100 bg-blue-50/50 p-4 shadow-sm">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-blue-600">
            <MessageCircle className="h-3.5 w-3.5" />
            次に聞くこと(話題の弾倉)
          </p>
          <input
            value={form.nextTopic}
            onChange={(event) => update({ nextTopic: event.target.value })}
            placeholder="例: 論文PDFのお礼を伝える"
            className={`${INPUT_CLASS} mt-2.5`}
          />
          <p className="mt-2 text-[11px] leading-relaxed text-blue-400">
            次に会う直前、ここを見るだけで会話を始められます
          </p>
        </section>

        <FormSection title="詳細(あとからでOK)">
          <div className="flex items-center gap-3">
            <Avatar
              name={form.name}
              photo={form.photoData === "" ? undefined : form.photoData}
              size="lg"
            />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  disabled={isProcessingPhoto}
                  className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-gray-600 transition hover:border-blue-300 hover:text-blue-500 disabled:cursor-wait disabled:text-gray-300"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  {isProcessingPhoto ? "読み込み中…" : "写真を選ぶ"}
                </button>
                {form.photoData !== "" && (
                  <button
                    type="button"
                    onClick={() => update({ photoData: "" })}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-medium text-gray-400 transition hover:bg-red-50 hover:text-red-500"
                  >
                    <X className="h-3 w-3" />
                    写真を削除
                  </button>
                )}
              </div>
              <p className="text-[11px] leading-relaxed text-gray-400">
                フォルダの画像を端末内で縮小して保存します。送信はされません。
              </p>
            </div>
          </div>
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file !== undefined) handlePhotoSelected(file);
              event.target.value = ""; // 同じファイルを選び直せるようにリセット
            }}
          />

          <FormField label="所属" icon={<Building2 className="h-3.5 w-3.5" />}>
            <input
              value={form.organization}
              onChange={(event) => update({ organization: event.target.value })}
              placeholder="例: 株式会社スマートリンク"
              className={INPUT_CLASS}
            />
          </FormField>

          <FormField label="出会った日" icon={<Calendar className="h-3.5 w-3.5" />}>
            <input
              type="date"
              value={form.metAt}
              onChange={(event) => update({ metAt: event.target.value })}
              className={INPUT_CLASS}
            />
          </FormField>

          <FormField label="出会った場所・コミュニティ" icon={<MapPin className="h-3.5 w-3.5" />}>
            <input
              value={form.context}
              onChange={(event) => update({ context: event.target.value })}
              placeholder="例: 渋谷の交流会 / 東京もくもく会"
              className={INPUT_CLASS}
            />
          </FormField>
        </FormSection>

        <FormSection title="SNSリンク(自分用の参照メモ)">
          <SocialLinksEditor
            links={form.socialLinks}
            onChange={(next) => update({ socialLinks: next })}
          />
          {sanitizeSocialLinks(form.socialLinks).length > 0 && (
            <div>
              <p className="mb-1.5 text-[11px] font-medium text-gray-400">タップで開く(確認あり)</p>
              <SocialLinksRow links={sanitizeSocialLinks(form.socialLinks)} />
            </div>
          )}
        </FormSection>

        <FormSection title="メモ">
          <FormField label="その他メモ" icon={<StickyNote className="h-3.5 w-3.5" />}>
            <textarea
              value={form.memo}
              onChange={(event) => update({ memo: event.target.value })}
              placeholder="話した内容、印象に残ったことなど(誰にも見られません)"
              rows={4}
              className={`${INPUT_CLASS} resize-none leading-relaxed`}
            />
          </FormField>
        </FormSection>

        {mode === "edit" && onDelete !== undefined && (
          <section className="bg-white shadow-sm border border-gray-100 rounded-2xl p-4">
            {confirmingDelete ? (
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-gray-500">
                  このカードを削除しますか？ この操作は取り消せません。
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                    className="flex-1 rounded-xl border border-gray-200 bg-white py-2.5 text-xs font-medium text-gray-500 transition hover:bg-gray-50"
                  >
                    キャンセル
                  </button>
                  <button
                    type="button"
                    onClick={onDelete}
                    className="flex-1 rounded-xl bg-red-500 py-2.5 text-xs font-semibold text-white transition hover:bg-red-600"
                  >
                    削除する
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-medium text-red-500 transition hover:bg-red-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                このカードを削除
              </button>
            )}
          </section>
        )}
      </div>

      {/* 保存バー(max-w-[400px] のまま画面下部へ固定) */}
      <div className="fixed bottom-0 left-1/2 z-10 w-full max-w-[400px] -translate-x-1/2 border-t border-gray-100 bg-gray-50/90 px-5 pb-5 pt-3 backdrop-blur">
        {/* 引き継ぎ提案チップ(R1改善#2/#3): 場所が未入力の間だけ、保存動線の途中に提示する */}
        {mode === "add" && suggestedContext !== undefined && form.context.trim() === "" && (
          <button
            type="button"
            onClick={() => update({ context: suggestedContext })}
            className="mx-auto mb-2 flex max-w-full items-center gap-1.5 rounded-full border border-blue-100 bg-blue-50/70 px-3 py-1.5 text-[11px] font-medium text-blue-600 transition hover:border-blue-300 hover:bg-blue-50"
          >
            <MapPin className="h-3 w-3 shrink-0" />
            <span className="truncate">前回と同じ場所にする: {suggestedContext}</span>
          </button>
        )}
        {!savable && (
          <p className="mb-2 text-center text-[11px] text-gray-400">
            名前がなくても、特徴や場所がひとつあれば保存できます
          </p>
        )}
        <button
          type="button"
          onClick={onSave}
          disabled={!savable}
          className="w-full rounded-2xl bg-blue-500 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-600 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-400"
        >
          {mode === "add" ? "この出会いを保存" : "変更を保存"}
        </button>
      </div>
    </div>
  );
}

/* ================================================================
 * 6. 画面コンポーネント
 * ============================================================== */

/** エントリー画面の機能紹介1行 */
function FeatureRow({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-500">
        {icon}
      </div>
      <div>
        <p className="text-sm font-semibold text-gray-700">{title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-gray-400">{description}</p>
      </div>
    </div>
  );
}

/** アプリ起動時のエントリー画面 */
function EntryScreen({ onStart }: { onStart: () => void }) {
  return (
    <div className="flex min-h-dvh flex-col justify-between px-6 pb-10 pt-24">
      <div>
        <div className="flex h-20 w-20 items-center justify-center rounded-[28px] bg-blue-500 shadow-lg shadow-blue-200">
          <Users className="h-10 w-10 text-white" />
        </div>
        <h1 className="mt-6 text-3xl font-bold tracking-tight text-gray-800">Hitto</h1>
        <p className="mt-2 text-sm leading-relaxed text-gray-400">
          出会った人を、こっそり覚えておく。
          <br />
          自分専用の名前カンニングシート。
        </p>

        <div className="mt-10 space-y-5">
          <FeatureRow
            icon={<Sparkles className="h-4 w-4" />}
            title="3タップで特徴メモ"
            description="配置が固定のチップを押すだけ。指が覚えるので、画面を見ずに記録できます。"
          />
          <FeatureRow
            icon={<EyeOff className="h-4 w-4" />}
            title="のぞき見されない"
            description="一覧に出るのは名前と日付だけ。特徴やメモは、開くまで伏せられています。"
          />
          <FeatureRow
            icon={<Lock className="h-4 w-4" />}
            title="つながらない・送らない"
            description="共有機能はありません。あなたのメモが相手や誰かに届くことは一切ありません。"
          />
        </div>
      </div>

      <button
        type="button"
        onClick={onStart}
        className="w-full rounded-2xl bg-blue-500 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-600"
      >
        はじめる
      </button>
    </div>
  );
}

/** ログイン画面(デモのため入力値は検証しない) */
function LoginScreen({ onLogin, onBack }: { onLogin: () => void; onBack: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  return (
    <div className="min-h-dvh">
      <ScreenHeader title="ログイン" onBack={onBack} />
      <div className="px-5 pt-8">
        <h2 className="text-xl font-bold text-gray-800">おかえりなさい</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-gray-400">
          デモ版のため、未入力のままログインできます。
        </p>

        <div className="mt-6 space-y-4">
          <FormField label="メールアドレス" icon={<Mail className="h-3.5 w-3.5" />}>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              className={INPUT_CLASS}
            />
          </FormField>
          <FormField label="パスワード" icon={<Lock className="h-3.5 w-3.5" />}>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="••••••••"
              autoComplete="current-password"
              className={INPUT_CLASS}
            />
          </FormField>
        </div>

        <button
          type="button"
          onClick={onLogin}
          className="mt-8 w-full rounded-2xl bg-blue-500 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-600"
        >
          ログインする
        </button>
        <p className="mt-4 text-center text-xs text-gray-400">
          アカウントをお持ちでない方は{" "}
          <button
            type="button"
            onClick={onLogin}
            className="font-medium text-blue-500 hover:underline"
          >
            新規作成
          </button>
        </p>
      </div>
    </div>
  );
}

/** ホーム画面: 検索・(折りたたみ式)タグ絞り込み・名前リスト・FAB */
interface HomeScreenProps {
  records: EncounterRecord[];
  allTags: string[];
  searchQuery: string;
  activeTag: string | null;
  /** 一覧に顔写真を表示するか(既定OFF。のぞき見防止のためのオプトイン設定) */
  showListPhotos: boolean;
  onSearchChange: (value: string) => void;
  onTagChange: (tag: string | null) => void;
  onToggleImportant: (id: string) => void;
  onOpenSettings: () => void;
  onAddCard: () => void;
  onSelectCard: (id: string) => void;
}

function HomeScreen({
  records,
  allTags,
  searchQuery,
  activeTag,
  showListPhotos,
  onSearchChange,
  onTagChange,
  onToggleImportant,
  onOpenSettings,
  onAddCard,
  onSelectCard,
}: HomeScreenProps) {
  // のぞき見防止: 特徴語のチップは標準で畳んでおき、ユーザーが開いた時だけ表示する
  const [filtersOpen, setFiltersOpen] = useState(false);

  // 編集・削除でタグが消えた場合に備え、実在するタグのみを有効な絞り込みとして扱う
  const currentTag = activeTag !== null && allTags.includes(activeTag) ? activeTag : null;
  const showTagFilter = (filtersOpen || currentTag !== null) && allTags.length > 0;

  const visibleRecords = useMemo(() => {
    const query = toSearchable(searchQuery.trim());
    return records
      .filter((record) => {
        if (currentTag !== null && !record.tags.includes(currentTag)) return false;
        if (query === "") return true;
        const haystack = [
          record.name,
          record.context,
          record.organization,
          record.nextTopic,
          record.memo,
          record.tags.join(" "),
        ]
          .filter((value): value is string => value !== undefined)
          .map(toSearchable)
          .join(" ");
        return haystack.includes(query);
      })
      .sort((a, b) => {
        // 第1キー: ピン留め(isImportant)は既存の並び順に関わらず常に最上部へ
        const aPinned = a.isImportant === true ? 1 : 0;
        const bPinned = b.isImportant === true ? 1 : 0;
        if (aPinned !== bPinned) return bPinned - aPinned;
        if (a.metAt !== b.metAt) return a.metAt < b.metAt ? 1 : -1; // 第2キー: 出会った日の新しい順
        return b.createdAt.localeCompare(a.createdAt); // 第3キー: 同日は作成の新しい順
      });
  }, [records, currentTag, searchQuery]);

  const hasAnyRecord = records.length > 0;
  const isFiltering = searchQuery.trim() !== "" || currentTag !== null;

  return (
    <div className="min-h-dvh pb-28">
      <header className="sticky top-0 z-10 border-b border-gray-100 bg-gray-50/90 backdrop-blur">
        <div className="flex h-14 items-center justify-between px-5">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-500">
              <Users className="h-4 w-4 text-white" />
            </span>
            <span className="text-base font-bold tracking-tight text-gray-800">Hitto</span>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="設定"
            className="flex h-10 w-10 items-center justify-center rounded-full text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
          >
            <Settings className="h-5 w-5" />
          </button>
        </div>

        <div className="px-5 pb-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-300" />
              <input
                value={searchQuery}
                onChange={(event) => onSearchChange(event.target.value)}
                placeholder="名前・特徴・話題から検索"
                className="w-full rounded-full border border-gray-200 bg-white py-2.5 pl-10 pr-9 text-sm text-gray-800 shadow-sm outline-none transition placeholder:text-gray-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              />
              {searchQuery !== "" && (
                <button
                  type="button"
                  onClick={() => onSearchChange("")}
                  aria-label="検索をクリア"
                  className="absolute right-2.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-gray-100 text-gray-400 transition hover:bg-gray-200"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {/* 特徴チップは「開いた時だけ」見える。隣から覗かれても名前リストにしか見えない */}
            <button
              type="button"
              onClick={() => setFiltersOpen((value) => !value)}
              aria-label="特徴タグで絞り込み"
              aria-pressed={showTagFilter}
              className={`flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full border shadow-sm transition ${
                showTagFilter
                  ? "border-blue-200 bg-blue-50/70 text-blue-500"
                  : "border-gray-200 bg-white text-gray-400 hover:border-blue-300 hover:text-blue-500"
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>
          </div>

          {showTagFilter && (
            <div className="mt-3 flex gap-2 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <FilterChip
                label="すべて"
                active={currentTag === null}
                onClick={() => onTagChange(null)}
              />
              {allTags.map((tag) => (
                <FilterChip
                  key={tag}
                  label={`#${tag}`}
                  active={currentTag === tag}
                  onClick={() => onTagChange(currentTag === tag ? null : tag)}
                />
              ))}
            </div>
          )}
        </div>
      </header>

      <div className="px-5 pt-4">
        {visibleRecords.length > 0 && (
          <>
            <p className="mb-3 text-[11px] font-medium text-gray-400">
              {visibleRecords.length}件の出会い
            </p>
            <div className="space-y-3">
              {visibleRecords.map((record) => (
                <RecordCard
                  key={record.id}
                  record={record}
                  showPhoto={showListPhotos}
                  onClick={() => onSelectCard(record.id)}
                  onToggleImportant={() => onToggleImportant(record.id)}
                />
              ))}
            </div>
          </>
        )}

        {visibleRecords.length === 0 && !hasAnyRecord && (
          <EmptyState
            icon={<UserPlus className="h-7 w-7" />}
            title="まだカンニングシートは空です"
            description={"会ったら、名前か特徴をひとつだけ。\n設定から名簿を読み込んで始めることもできます。"}
            action={
              <button
                type="button"
                onClick={onAddCard}
                className="rounded-full bg-blue-500 px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-600"
              >
                最初のカードをつくる
              </button>
            }
          />
        )}

        {visibleRecords.length === 0 && hasAnyRecord && isFiltering && (
          <EmptyState
            icon={<SearchX className="h-7 w-7" />}
            title="見つかりませんでした"
            description={"検索条件に合うカードがありません。\nキーワードやタグを変えてみてください。"}
            action={
              <button
                type="button"
                onClick={() => {
                  onSearchChange("");
                  onTagChange(null);
                }}
                className="rounded-full border border-gray-200 bg-white px-5 py-2.5 text-xs font-medium text-gray-500 transition hover:border-blue-300 hover:text-blue-500"
              >
                条件をクリア
              </button>
            }
          />
        )}
      </div>

      {/* FAB(max-w-[400px] のレールに沿って右下へ固定) */}
      <div className="pointer-events-none fixed bottom-6 left-1/2 z-10 w-full max-w-[400px] -translate-x-1/2 px-5">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onAddCard}
            aria-label="出会いを記録"
            className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full bg-blue-500 text-white shadow-lg shadow-blue-200 transition hover:bg-blue-600 active:scale-95"
          >
            <Plus className="h-6 w-6" />
          </button>
        </div>
      </div>
    </div>
  );
}

/** 設定画面 */
interface SettingsScreenProps {
  recordCount: number;
  tagCount: number;
  showListPhotos: boolean;
  onToggleListPhotos: () => void;
  onImportRoster: () => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
  onBack: () => void;
  onResetDemo: () => void;
  onLogout: () => void;
}

function SettingsScreen({
  recordCount,
  tagCount,
  showListPhotos,
  onToggleListPhotos,
  onImportRoster,
  onExportBackup,
  onImportBackup,
  onBack,
  onResetDemo,
  onLogout,
}: SettingsScreenProps) {
  const [confirmingReset, setConfirmingReset] = useState(false);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="min-h-dvh pb-10">
      <ScreenHeader title="設定" onBack={onBack} />

      <div className="space-y-4 px-5 pt-4">
        <div className="grid grid-cols-2 gap-3">
          <section className="bg-white shadow-sm border border-gray-100 rounded-2xl p-4">
            <Users className="h-4 w-4 text-blue-500" />
            <p className="mt-2 text-2xl font-bold text-gray-800">{recordCount}</p>
            <p className="mt-0.5 text-[11px] text-gray-400">記録した人数</p>
          </section>
          <section className="bg-white shadow-sm border border-gray-100 rounded-2xl p-4">
            <Tag className="h-4 w-4 text-blue-500" />
            <p className="mt-2 text-2xl font-bold text-gray-800">{tagCount}</p>
            <p className="mt-0.5 text-[11px] text-gray-400">使用中のタグ</p>
          </section>
        </div>

        {/* のぞき見防止の既定を守りつつ、写真表示はユーザーの意思でオンにできる */}
        <FormSection title="プライバシー">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm text-gray-600">一覧に顔写真を表示</p>
              <p className="mt-1 text-[11px] leading-relaxed text-gray-400">
                オフのままなら、一覧は名前だけの「ただのリスト」に見えます。
                写真はカードを開いた画面では常に表示されます。
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={showListPhotos}
              aria-label="一覧に顔写真を表示"
              onClick={onToggleListPhotos}
              className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                showListPhotos ? "bg-blue-500" : "bg-gray-200"
              }`}
            >
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                  showListPhotos ? "left-[22px]" : "left-0.5"
                }`}
              />
            </button>
          </div>
        </FormSection>

        {/* ROM専名簿インポート: 取り込むだけ。自分の情報は1バイトも送らない */}
        <FormSection title="名簿のインポート">
          <p className="text-xs leading-relaxed text-gray-500">
            主催者が公開した名簿URLから、参加者の名前だけを取り込みます。
            あなたの情報が相手や主催者に送られることはありません。
          </p>
          <button
            type="button"
            onClick={onImportRoster}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-blue-100 bg-blue-50/60 py-2.5 text-xs font-semibold text-blue-500 transition hover:border-blue-300 hover:bg-blue-50"
          >
            <Download className="h-3.5 w-3.5" />
            (テスト用)イベント名簿をインポート
          </button>
          <p className="text-[11px] leading-relaxed text-gray-400">
            押すと「東京もくもく会 #42」の名簿(3名)が追加されます。
            取り込んだ人のカードを開くと、特徴タグやメモを自分用に追記できます。
            同じ名簿を二度読み込んでも、登録済みの人は重複しません。
          </p>
        </FormSection>

        {/* ローカル原則の補完: 「非公開」だが「非永続」ではない。端末を跨ぐ手段はユーザー自身が持つ */}
        <FormSection title="バックアップ">
          <p className="text-xs leading-relaxed text-gray-500">
            すべてのカードをJSONファイルとして書き出し・復元できます。
            ファイルはあなたの端末にのみ保存され、どこにも送信されません。
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onExportBackup}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white py-2.5 text-xs font-semibold text-gray-600 transition hover:border-blue-300 hover:text-blue-500"
            >
              <FileDown className="h-3.5 w-3.5" />
              書き出す
            </button>
            <button
              type="button"
              onClick={() => backupFileInputRef.current?.click()}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white py-2.5 text-xs font-semibold text-gray-600 transition hover:border-blue-300 hover:text-blue-500"
            >
              <FileUp className="h-3.5 w-3.5" />
              読み込む
            </button>
          </div>
          <input
            ref={backupFileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file !== undefined) onImportBackup(file);
              event.target.value = ""; // 同じファイルを連続で選択できるようにリセット
            }}
          />
        </FormSection>

        <FormSection title="データ管理">
          {confirmingReset ? (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed text-gray-500">
                すべてのカードを消去し、初期のデモデータ3件に戻します。よろしいですか？
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmingReset(false)}
                  className="flex-1 rounded-xl border border-gray-200 bg-white py-2.5 text-xs font-medium text-gray-500 transition hover:bg-gray-50"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmingReset(false);
                    onResetDemo();
                  }}
                  className="flex-1 rounded-xl bg-blue-500 py-2.5 text-xs font-semibold text-white transition hover:bg-blue-600"
                >
                  リセットする
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingReset(true)}
              className="flex w-full items-center gap-2.5 rounded-xl py-1 text-left text-sm text-gray-600 transition hover:text-blue-500"
            >
              <RotateCcw className="h-4 w-4 text-blue-400" />
              デモデータをリセット
            </button>
          )}
        </FormSection>

        <FormSection title="アプリについて">
          <div className="flex items-center justify-between text-sm text-gray-600">
            <span className="flex items-center gap-2.5">
              <Info className="h-4 w-4 text-blue-400" />
              バージョン
            </span>
            <span className="text-xs text-gray-400">v1.0.0</span>
          </div>
          <p className="flex items-start gap-2.5 text-[11px] leading-relaxed text-gray-400">
            <Lock className="mt-px h-3.5 w-3.5 shrink-0 text-blue-300" />
            記録はこの端末のローカルストレージにのみ自動保存されます。共有・公開・送信の機能はありません。
          </p>
        </FormSection>

        <button
          type="button"
          onClick={onLogout}
          className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-red-100 bg-white py-3 text-sm font-medium text-red-500 shadow-sm transition hover:bg-red-50"
        >
          <LogOut className="h-4 w-4" />
          ログアウト
        </button>
        <p className="text-center text-[11px] text-gray-300">
          ログアウトしてもデモデータは保持されます
        </p>
      </div>
    </div>
  );
}

/* ================================================================
 * 7. ルートコンポーネント(ステートマシン)
 * ============================================================== */

export default function HittoApp() {
  const [view, setView] = useState<AppView>("ENTRY");
  /** 初期値は空配列(決定的) → マウント後に localStorage から読み込む(ハイドレーション安全) */
  const [records, setRecords] = useState<EncounterRecord[]>([]);
  const [bootState, setBootState] = useState<"loading" | "ready">("loading");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<EncounterFormState>(() => createEmptyForm("2026-01-01"));
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  /** 一覧での顔写真表示(のぞき見防止のため既定OFF。設定で切り替え・永続化) */
  const [showListPhotos, setShowListPhotos] = useState(false);

  /* --- トースト通知(一元管理。action 付きで Undo に対応) --- */
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = (
    message: string,
    options?: { duration?: number; action?: ToastAction },
  ): void => {
    setToast({ message, action: options?.action });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), options?.duration ?? 2400);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  /* --- 起動シーケンス: 保存データの読み込みは「マウント後」に行う --- */
  useEffect(() => {
    const saved = loadRecordsFromStorage();
    setRecords(saved ?? INITIAL_RECORDS); // キーが無い初回起動のみデモデータを注入
    let onboarded = false;
    let listPhotos = false;
    try {
      onboarded = window.localStorage.getItem(STORAGE_KEY_ONBOARDED) === "true";
      listPhotos = window.localStorage.getItem(STORAGE_KEY_SHOW_PHOTOS) === "true";
    } catch {
      onboarded = false;
      listPhotos = false;
    }
    if (onboarded) setView("HOME"); // 2回目以降はオンボーディングを挟まず直接ホームへ
    setShowListPhotos(listPhotos);
    setBootState("ready");
  }, []);

  /* --- 自動保存: records の変化を localStorage へ反映(読み込み完了前は書かない) --- */
  useEffect(() => {
    if (bootState !== "ready") return;
    saveRecordsToStorage(records);
  }, [records, bootState]);

  /* --- 画面遷移時はスクロール位置を先頭へ戻す --- */
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [view]);

  /** 全カードから重複なしのタグ一覧を導出(登場順を維持) */
  const allTags = useMemo(() => {
    const seen = new Set<string>();
    for (const record of records) {
      for (const tag of record.tags) seen.add(tag);
    }
    return Array.from(seen);
  }, [records]);

  /* --- 認証(デモ): オンボーディング通過のみを記憶する --- */

  const handleLogin = (): void => {
    try {
      window.localStorage.setItem(STORAGE_KEY_ONBOARDED, "true");
    } catch {
      // 保存できない環境でもログイン自体は通す
    }
    setView("HOME");
  };

  /** 一覧の顔写真表示をトグルし、選択を永続化する */
  const handleToggleListPhotos = (): void => {
    setShowListPhotos((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY_SHOW_PHOTOS, next ? "true" : "false");
      } catch {
        // 保存できなくても表示の切り替え自体は有効
      }
      return next;
    });
  };

  const handleLogout = (): void => {
    try {
      window.localStorage.removeItem(STORAGE_KEY_ONBOARDED);
    } catch {
      // noop
    }
    setView("ENTRY");
  };

  /* --- 個人の記録 --- */

  const handleOpenAdd = (): void => {
    // 連続入力支援(R1改善#2/#3): 無言の自動プリフィルはやめ、フォームは空で開く。
    // 直近の「出会った場所」は保存バー上の提案チップとして提示し、タップで明示的に採用する
    // (= 実質空カードの即保存を防ぎ、別会場での誤引き継ぎも起きない)
    setForm(createEmptyForm(todayString()));
    setView("ADD_CARD");
  };

  /** カードを開く(R1改善#5): まず読み取り専用のカンニングビューを表示する */
  const handleOpenView = (id: string): void => {
    if (!records.some((record) => record.id === id)) return;
    setEditingId(id);
    setView("VIEW_CARD");
  };

  /** 要フォローアップのピン留めをトグル(undefined は false として反転) */
  const handleToggleImportant = (id: string): void => {
    setRecords((prev) =>
      prev.map((record) =>
        record.id === id ? { ...record, isImportant: record.isImportant !== true } : record,
      ),
    );
  };

  const handleOpenEdit = (id: string): void => {
    const target = records.find((record) => record.id === id);
    if (target === undefined) return;
    setEditingId(id);
    setForm(recordToForm(target));
    setView("EDIT_CARD");
  };

  /** フォーム → レコードのフィールド正規化(空文字は undefined へ) */
  const buildFieldsFromForm = (
    current: EncounterFormState,
  ): Omit<EncounterRecord, "id" | "createdAt" | "metAt" | "tags" | "socialLinks"> => ({
    name: normalize(current.name),
    photoData: normalize(current.photoData),
    context: normalize(current.context),
    organization: normalize(current.organization),
    nextTopic: normalize(current.nextTopic),
    memo: normalize(current.memo),
  });

  const handleSaveNew = (): void => {
    if (!isFormSavable(form)) return;
    const newRecord: EncounterRecord = {
      id: generateId(),
      ...buildFieldsFromForm(form),
      socialLinks: sanitizeSocialLinks(form.socialLinks),
      tags: form.tags,
      metAt: form.metAt.trim() !== "" ? form.metAt : todayString(),
      createdAt: new Date().toISOString(),
    };
    setRecords((prev) => [newRecord, ...prev]);
    // 保存直後のカードが絞り込みで隠れないよう、検索条件をクリアして一覧へ戻す
    setSearchQuery("");
    setActiveTag(null);
    setView("HOME");
  };

  const handleSaveEdit = (): void => {
    if (editingId === null || !isFormSavable(form)) return;
    setRecords((prev) =>
      prev.map((record) =>
        record.id === editingId
          ? {
              ...record,
              ...buildFieldsFromForm(form),
              socialLinks: sanitizeSocialLinks(form.socialLinks),
              tags: form.tags,
              metAt: form.metAt.trim() !== "" ? form.metAt : record.metAt,
            }
          : record,
      ),
    );
    setEditingId(null);
    setView("HOME");
  };

  /** 削除は即時反映しつつ、5秒間の Undo をトーストで提供する */
  const handleDelete = (): void => {
    if (editingId === null) return;
    const target = records.find((record) => record.id === editingId);
    setRecords((prev) => prev.filter((record) => record.id !== editingId));
    setEditingId(null);
    setView("HOME");
    if (target !== undefined) {
      showToast("カードを削除しました", {
        duration: 5000,
        action: {
          label: "元に戻す",
          onClick: () => {
            setRecords((prev) => [target, ...prev]);
            showToast("削除を取り消しました");
          },
        },
      });
    }
  };

  /* --- 名簿・バックアップ --- */

  /**
   * ROM専名簿のインポート(モック)。
   * 本番では「URL → fetch → 正規化」になるが、追加ロジックはこの関数に閉じている。
   * 名前+context をキーに突合し、同じ名簿を二度読み込んでも重複させない。
   */
  const handleImportRoster = (): void => {
    const existingKeys = new Set(
      records.map((record) => `${record.name ?? ""}|${record.context ?? ""}`),
    );
    const fresh = ROSTER_IMPORT_SAMPLE.filter(
      (entry) => !existingKeys.has(`${entry.name}|${entry.context}`),
    );
    if (fresh.length === 0) {
      showToast("この名簿はすべて取り込み済みです");
      return;
    }
    const today = todayString();
    const imported: EncounterRecord[] = fresh.map((entry, index) => ({
      id: generateId(),
      name: entry.name,
      context: entry.context,
      socialLinks: [],
      tags: [],
      metAt: today,
      createdAt: new Date(Date.now() + index).toISOString(), // 取込順を保つための微小オフセット
    }));
    setRecords((prev) => [...imported, ...prev]);
    setSearchQuery("");
    setActiveTag(null);
    setView("HOME");
    const skipped = ROSTER_IMPORT_SAMPLE.length - fresh.length;
    showToast(
      skipped > 0
        ? `名簿をダウンロードしました(新規${fresh.length}名・取り込み済み${skipped}名)`
        : `名簿をダウンロードしました(${fresh.length}名)`,
    );
  };

  /** 全カードをJSONファイルとして書き出す(端末内で完結。どこにも送信しない) */
  const handleExportBackup = (): void => {
    try {
      const blob = new Blob([JSON.stringify(records, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `hitto-backup-${todayString()}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      showToast("バックアップを書き出しました");
    } catch {
      showToast("書き出しに失敗しました");
    }
  };

  /** バックアップJSONを検証してから復元する(置き換えは確認を挟む) */
  const handleImportBackup = (file: File): void => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      const parsed = parseRecords(text);
      if (parsed === null) {
        showToast("読み込めませんでした(形式が不正です)");
        return;
      }
      const confirmed = window.confirm(
        `バックアップ(${parsed.length}件)で現在のデータを置き換えます。よろしいですか？`,
      );
      if (!confirmed) return;
      setRecords(parsed);
      setSearchQuery("");
      setActiveTag(null);
      setView("HOME");
      showToast(`${parsed.length}件のカードを復元しました`);
    };
    reader.onerror = () => showToast("読み込めませんでした");
    reader.readAsText(file);
  };

  const handleResetDemo = (): void => {
    setRecords(INITIAL_RECORDS);
    setSearchQuery("");
    setActiveTag(null);
    showToast("デモデータをリセットしました");
  };

  return (
    <div className="min-h-dvh bg-gray-50">
      <main className="relative mx-auto min-h-dvh w-full max-w-[400px] sm:border-x sm:border-gray-200/70">
        {bootState === "loading" ? (
          /* 起動スプラッシュ: 保存データの読み込みが終わるまでの決定的なプレースホルダ */
          <div className="flex min-h-dvh items-center justify-center" aria-label="読み込み中">
            <div className="flex h-16 w-16 animate-pulse items-center justify-center rounded-[22px] bg-blue-500 shadow-lg shadow-blue-200">
              <Users className="h-8 w-8 text-white" />
            </div>
          </div>
        ) : (
          <>
            {view === "ENTRY" && <EntryScreen onStart={() => setView("LOGIN")} />}

            {view === "LOGIN" && (
              <LoginScreen onLogin={handleLogin} onBack={() => setView("ENTRY")} />
            )}

            {view === "HOME" && (
              <HomeScreen
                records={records}
                allTags={allTags}
                searchQuery={searchQuery}
                activeTag={activeTag}
                showListPhotos={showListPhotos}
                onSearchChange={setSearchQuery}
                onTagChange={setActiveTag}
                onToggleImportant={handleToggleImportant}
                onOpenSettings={() => setView("SETTINGS")}
                onAddCard={handleOpenAdd}
                onSelectCard={handleOpenView}
              />
            )}

            {/* R1改善#5: カードを開くとまず読み取り専用のカンニングビュー */}
            {view === "VIEW_CARD" &&
              (() => {
                const target = records.find((record) => record.id === editingId);
                if (target === undefined) return null;
                return (
                  <CheatSheetView
                    record={target}
                    onBack={() => {
                      setEditingId(null);
                      setView("HOME");
                    }}
                    onEdit={() => handleOpenEdit(target.id)}
                    onToggleImportant={() => handleToggleImportant(target.id)}
                  />
                );
              })()}

            {view === "ADD_CARD" && (
              <CardForm
                mode="add"
                form={form}
                onChange={setForm}
                onSave={handleSaveNew}
                onBack={() => setView("HOME")}
                onNotify={showToast}
                suggestedContext={getLatestRecord(records)?.context}
              />
            )}

            {view === "EDIT_CARD" && (
              <CardForm
                mode="edit"
                form={form}
                onChange={setForm}
                onSave={handleSaveEdit}
                onBack={() => setView("VIEW_CARD")}
                onDelete={handleDelete}
                onNotify={showToast}
              />
            )}

            {view === "SETTINGS" && (
              <SettingsScreen
                recordCount={records.length}
                tagCount={allTags.length}
                showListPhotos={showListPhotos}
                onToggleListPhotos={handleToggleListPhotos}
                onImportRoster={handleImportRoster}
                onExportBackup={handleExportBackup}
                onImportBackup={handleImportBackup}
                onBack={() => setView("HOME")}
                onResetDemo={handleResetDemo}
                onLogout={handleLogout}
              />
            )}
          </>
        )}

        {toast !== null && <ToastBanner message={toast.message} action={toast.action} />}
      </main>
    </div>
  );
}
