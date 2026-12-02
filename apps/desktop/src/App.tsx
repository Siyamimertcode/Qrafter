import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { openUrl } from "@tauri-apps/plugin-opener";
import brandLogo from "./assets/qrafter-logo.png";
import { createPreviewSuffix, dynamicCode, dynamicPreviewUrl } from "./dynamic-link";
import {
  contrastRatio,
  defaultDesign,
  qrVersion,
  renderQrPng,
  renderQrSvg,
  svgDataUrl,
  type QrDesign,
} from "./qr-design";
import {
  ArrowRight,
  BookOpen,
  Check,
  CircleHelp,
  Copy,
  Download,
  ExternalLink,
  Globe2,
  Heart,
  LayoutDashboard,
  Link2,
  LoaderCircle,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import "./App.css";

type Profile = { firstName: string; lastName: string; birthDate: string };
type Qr = {
  id: string;
  title: string;
  kind: "static" | "dynamic";
  qrType: string;
  payload: string;
  target: string | null;
  shortCode: string | null;
  status: string;
  createdAt: string;
  deletedAt: string | null;
  favorite: boolean;
  design: QrDesign;
};
type Hosting = {
  owner: string;
  repo: string;
  baseUrl: string;
  connected: boolean;
};
type Snapshot = {
  profile: Profile | null;
  records: Qr[];
  hosting: Hosting | null;
};
type View =
  "dashboard" | "create" | "library" | "dynamic" | "settings" | "trash";
type StaticType =
  "url" | "text" | "wifi" | "vcard" | "email" | "phone" | "sms" | "whatsapp";
const staticTypes: { id: StaticType; label: string; hint: string }[] = [
  { id: "url", label: "Web sitesi", hint: "Bir sayfaya yönlendir" },
  { id: "text", label: "Metin", hint: "Kısa bilgi paylaş" },
  { id: "wifi", label: "Wi-Fi", hint: "Ağa kolayca bağlan" },
  { id: "vcard", label: "Kartvizit", hint: "İletişim bilgilerini kaydet" },
  { id: "email", label: "E-posta", hint: "Yeni ileti oluştur" },
  { id: "phone", label: "Telefon", hint: "Arama başlat" },
  { id: "sms", label: "SMS", hint: "Mesaj oluştur" },
  { id: "whatsapp", label: "WhatsApp", hint: "Sohbet aç" },
];
const emptySnapshot: Snapshot = { profile: null, records: [], hosting: null };
type Preferences = { density: number; moduleShape: QrDesign["moduleShape"] };
const preferenceKey = "qrafter.preferences.v1";
function loadPreferences(): Preferences {
  try {
    const stored = JSON.parse(localStorage.getItem(preferenceKey) || "null");
    if (
      stored &&
      Number.isInteger(stored.density) &&
      stored.density >= 0 &&
      stored.density <= 7 &&
      ["square", "rounded", "dots", "diamond"].includes(stored.moduleShape)
    )
      return stored as Preferences;
  } catch {
    // Corrupt or unavailable local preferences should not prevent app startup.
  }
  return { density: 0, moduleShape: "square" };
}
function DensitySlider({
  id,
  value,
  onChange,
}: {
  id: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="density-slider">
      <div className="density-slider-top">
        <strong>Yoğunluk</strong>
        <span>Seviye {value + 1} / 8</span>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={7}
        step={1}
        value={value}
        aria-label="QR yoğunluğu"
        aria-valuetext={`Seviye ${value + 1}, ${value === 0 ? "kolay" : value === 7 ? "zor" : "orta"}`}
        style={{
          background: `linear-gradient(90deg, #3267f4 ${(value / 7) * 100}%, #e5eaf3 ${(value / 7) * 100}%)`,
        }}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <div className="density-slider-labels">
        <span>Kolay · az nokta</span>
        <span>Orta</span>
        <span>Zor · çok nokta</span>
      </div>
    </div>
  );
}
const clean = (value: string) => value.replace(/[\r\n]/g, " ").trim();
function wifiEscape(value: string) {
  return value.replace(/([\\;,:"'])/g, "\\$1");
}
function vcardEscape(value: string) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/[,;]/g, "\\$&");
}
export function staticPayload(
  type: StaticType,
  fields: Record<string, string>,
): string {
  const value = fields.value?.trim() ?? "";
  switch (type) {
    case "url": {
      if (!/^https?:\/\//i.test(value)) return "";
      try {
        const url = new URL(value);
        return url.hostname ? url.href : "";
      } catch {
        return "";
      }
    }
    case "text":
      return value;
    case "wifi":
      return fields.ssid
        ? `WIFI:T:${fields.security || "WPA"};S:${wifiEscape(fields.ssid)};P:${wifiEscape(fields.password || "")};H:${fields.hidden === "true" ? "true" : "false"};;`
        : "";
    case "vcard":
      return fields.first && fields.last
        ? `BEGIN:VCARD\nVERSION:3.0\nN:${vcardEscape(fields.last)};${vcardEscape(fields.first)};;;\nFN:${vcardEscape(fields.first)} ${vcardEscape(fields.last)}\n${fields.company ? `ORG:${vcardEscape(fields.company)}\n` : ""}${fields.phone ? `TEL:${vcardEscape(clean(fields.phone))}\n` : ""}${fields.email ? `EMAIL:${vcardEscape(clean(fields.email))}\n` : ""}${fields.website ? `URL:${vcardEscape(clean(fields.website))}\n` : ""}END:VCARD`
        : "";
    case "email":
      return value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
        ? `mailto:${encodeURIComponent(value)}`
        : "";
    case "phone":
      return value && /^\+?[0-9 ()-]{5,25}$/.test(value)
        ? `tel:${value.replace(/[^+0-9]/g, "")}`
        : "";
    case "sms":
      return value && /^\+?[0-9 ()-]{5,25}$/.test(value)
        ? `sms:${value.replace(/[^+0-9]/g, "")}`
        : "";
    case "whatsapp":
      return value && /^\+?[0-9 ()-]{5,25}$/.test(value)
        ? `https://wa.me/${value.replace(/\D/g, "")}`
        : "";
  }
}
function formatted(date: string) {
  return new Intl.DateTimeFormat("tr-TR", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(date));
}
function statusLabel(status: string) {
  return (
    (
      {
        ready: "Hazır",
        pending: "Yayın bekliyor",
        publishing: "Yayılıyor",
        published: "Yayında",
      } as Record<string, string>
    )[status] || status
  );
}
function useQrImage(value: string, design: QrDesign) {
  return useMemo(() => {
    if (!value) return "";
    try {
      return svgDataUrl(renderQrSvg(value, design, 320));
    } catch {
      return "";
    }
  }, [value, design]);
}
async function exportQr(qr: Qr, format: "svg" | "png") {
  const chosen = await save({
    defaultPath: `${qr.title.replace(/[<>:"/\\|?*]/g, "-") || "Qrafter"}.${format}`,
    filters: [{ name: format.toUpperCase(), extensions: [format] }],
  });
  if (!chosen) return;
  if (format === "svg") {
    const svg = renderQrSvg(qr.payload, qr.design, 1200);
    await writeTextFile(chosen, svg);
  } else {
    await writeFile(
      chosen,
      await renderQrPng(renderQrSvg(qr.payload, qr.design)),
    );
  }
}
function QrArtwork({
  value,
  design,
  small = false,
}: {
  value: string;
  design: QrDesign;
  small?: boolean;
}) {
  const image = useQrImage(value, design);
  return (
    <div className={`qr-artwork ${small ? "small" : ""}`}>
      {image ? (
        <img src={image} alt="QR kod önizlemesi" />
      ) : (
        <QrCode size={small ? 36 : 70} strokeWidth={1.2} />
      )}
    </div>
  );
}

function App() {
  const [preferences, setPreferences] = useState<Preferences>(loadPreferences);
  const [data, setData] = useState<Snapshot>(emptySnapshot);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>("dashboard");
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<
    "all" | "static" | "dynamic" | "favorite"
  >("all");
  const [profileForm, setProfileForm] = useState<Profile>({
    firstName: "",
    lastName: "",
    birthDate: "",
  });
  const [kind, setKind] = useState<"static" | "dynamic">("static");
  const [qrType, setQrType] = useState<StaticType>("url");
  const [title, setTitle] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [target, setTarget] = useState("");
  const [previewSuffix, setPreviewSuffix] = useState(createPreviewSuffix);
  const [design, setDesign] = useState<QrDesign>(() => ({
    ...defaultDesign,
    ...loadPreferences(),
  }));
  const [permanentDeleteId, setPermanentDeleteId] = useState<string | null>(
    null,
  );
  const [editTarget, setEditTarget] = useState("");
  const [token, setToken] = useState("");
  const [history, setHistory] = useState<[string, string, string][]>([]);
  const [scanCount, setScanCount] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    setData(await invoke<Snapshot>("get_snapshot"));
  }, []);
  useEffect(() => {
    refresh()
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, [refresh]);
  useEffect(() => {
    if (data.profile) setProfileForm(data.profile);
  }, [data.profile]);
  useEffect(() => {
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(preferences));
    } catch {
      setError("Oluşturma tercihleri bu cihazda kaydedilemedi.");
    }
  }, [preferences]);
  useEffect(() => {
    if (!data.hosting?.connected) return;
    const synchronize = async () => {
      for (const qr of data.records.filter(
        (item) =>
          item.kind === "dynamic" &&
          !item.deletedAt &&
          item.status === "pending",
      )) {
        try {
          await invoke("publish_qr", { id: qr.id });
          await refresh();
        } catch (failure) {
          setError(`Yayın bekliyor: ${String(failure)}`);
        }
      }
    };
    const timer = window.setInterval(() => void synchronize(), 60_000);
    return () => window.clearInterval(timer);
  }, [data.hosting?.connected, data.records, refresh]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!permanentDeleteId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) setPermanentDeleteId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [permanentDeleteId, busy]);
  const active = data.records.filter((qr) => !qr.deletedAt);
  const dynamic = active.filter((qr) => qr.kind === "dynamic");
  const current = data.records.find((qr) => qr.id === selected) ?? null;
  const payload = useMemo(
    () => staticPayload(qrType, fields),
    [qrType, fields],
  );
  const dynamicPreview =
    data.hosting?.owner === "Qrafter" && title.trim()
      ? dynamicPreviewUrl(data.hosting.baseUrl, title, previewSuffix)
      : "";
  const previewPayload = kind === "dynamic" ? dynamicPreview : payload;
  const moduleCount = useMemo(() => {
    if (!previewPayload) return null;
    try {
      return 4 * qrVersion(previewPayload, design.density) + 17;
    } catch {
      return null;
    }
  }, [previewPayload, design.density]);
  const weakContrast = [
    design.foreground,
    design.cornerOuter,
    design.cornerInner,
  ].some((color) => contrastRatio(color, design.background) < 4.5);
  const matches = active.filter((qr) => {
    const sameFilter =
      filter === "all" ||
      (filter === "favorite" ? qr.favorite : qr.kind === filter);
    return (
      sameFilter &&
      `${qr.title} ${qr.payload} ${qr.target || ""}`
        .toLocaleLowerCase("tr")
        .includes(query.toLocaleLowerCase("tr"))
    );
  });
  const setField = (name: string, value: string) =>
    setFields((old) => ({ ...old, [name]: value }));
  const run = async (action: () => Promise<void>, success?: string) => {
    setError("");
    setBusy(true);
    try {
      await action();
      await refresh();
      if (success) setNotice(success);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  async function openRecord(qr: Qr) {
    setSelected(qr.id);
    setEditTarget(qr.target || "");
    setHistory([]);
    setScanCount(null);
    if (qr.kind === "dynamic") {
      try {
        const [linkHistory, scans] = await Promise.all([
          invoke<[string, string, string][]>("link_history", { id: qr.id }),
          invoke<number | null>("get_scan_count", { id: qr.id }),
        ]);
        setHistory(linkHistory);
        setScanCount(scans);
      } catch (e) {
        setError(String(e));
      }
    }
  }
  async function create() {
    if (!title.trim()) {
      setError("QR koduna bir başlık verin.");
      return;
    }
    if (kind === "static" && !payload) {
      setError("Geçerli bir içerik girin.");
      return;
    }
    if (weakContrast) {
      setError(
        "Okunabilir bir QR için koyu model ve açık arka plan renkleri seçin.",
      );
      return;
    }
    if (moduleCount === null && (kind === "static" || data.hosting?.owner === "Qrafter")) {
      setError("İçerik QR kapasitesini aşıyor. Daha kısa bir içerik girin.");
      return;
    }
    await run(
      async () => {
        const id = await invoke<string>("create_qr", {
          input: {
            title,
            kind,
            qrType: kind === "dynamic" ? "url" : qrType,
            payload: kind === "static" ? payload : "",
            target: kind === "dynamic" ? target : null,
            previewCode:
              kind === "dynamic" && data.hosting?.owner === "Qrafter"
                ? dynamicCode(title, previewSuffix)
                : null,
            design,
          },
        });
        setTitle("");
        setFields({});
        setTarget("");
        setPreviewSuffix(createPreviewSuffix());
        setDesign({ ...defaultDesign, ...preferences });
        setSelected(id);
        setView("library");
        if (kind === "dynamic") {
          try {
            await invoke("publish_qr", { id });
            setNotice("Dinamik QR oluşturuldu ve yönlendirme adresi hazır.");
          } catch {
            setNotice(
              "QR kaydedildi. Yayın bekliyor; bağlantı gelince yeniden denenecek.",
            );
          }
        }
      },
      kind === "static" ? "QR kodu kaydedildi." : undefined,
    );
  }
  function nav(next: View) {
    setSelected(null);
    setError("");
    setView(next);
  }
  const greeting =
    new Date().getHours() < 12
      ? "Günaydın"
      : new Date().getHours() < 18
        ? "İyi günler"
        : "İyi akşamlar";
  if (loading)
    return (
      <div className="loading-screen">
        <LoaderCircle className="spin" size={32} /> Qrafter açılıyor
      </div>
    );
  if (!data.profile)
    return (
      <main className="onboarding">
        <div className="onboarding-brand">
          <img className="brand-mark" src={brandLogo} alt="" />
          <span className="brand-wordmark">Qrafter</span>
        </div>
        <div className="onboarding-grid">
          <section className="onboarding-story">
            <div className="eyebrow brand-wordmark">Qrafter</div>
            <h1>
              QR Kodların
              <br />
              <em>senin kontrolünde.</em>
            </h1>
            <p>
              Tüm QR kodlarını Qrafter’da üret, sakla ve yönet.
            </p>
            <div className="story-qr">
              <QrCode size={190} strokeWidth={0.75} />
              <div className="story-square" />
            </div>
            <div className="story-foot">
              <ShieldCheck size={17} /> Verilerin bu bilgisayarda saklanır.
              Hesap açman gerekmez.
            </div>
          </section>
          <section className="onboarding-form">
            <div className="step-counter">01 / 01</div>
            <h2>Başlayalım.</h2>
            <p>
              Çalışma alanını sana özel hazırlamak için birkaç bilgi yeterli.
            </p>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void run(
                  () => invoke("save_profile", { p: profileForm }),
                  "Hoş geldin!",
                );
              }}
            >
              <label>
                Adın
                <input
                  autoFocus
                  required
                  maxLength={80}
                  value={profileForm.firstName}
                  onChange={(e) =>
                    setProfileForm({
                      ...profileForm,
                      firstName: e.target.value,
                    })
                  }
                  placeholder="Adın"
                />
              </label>
              <label>
                Soyadın
                <input
                  required
                  maxLength={80}
                  value={profileForm.lastName}
                  onChange={(e) =>
                    setProfileForm({ ...profileForm, lastName: e.target.value })
                  }
                  placeholder="Soyadın"
                />
              </label>
              <label>
                Doğum tarihin
                <input
                  required
                  type="date"
                  max={new Date().toISOString().slice(0, 10)}
                  value={profileForm.birthDate}
                  onChange={(e) =>
                    setProfileForm({
                      ...profileForm,
                      birthDate: e.target.value,
                    })
                  }
                />
              </label>
              {error && <div className="alert error">{error}</div>}
              <button className="button primary wide" disabled={busy}>
                Çalışma alanımı aç <ArrowRight size={18} />
              </button>
            </form>
            <div className="privacy-note">
              E-posta ve şifre istemiyoruz. Bilgilerin yalnızca cihazında kalır.
            </div>
          </section>
        </div>
      </main>
    );
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <button className="logo" onClick={() => nav("dashboard")}>
          <img className="brand-mark" src={brandLogo} alt="" />
          <span className="brand-wordmark">Qrafter</span>
        </button>
        <div className="nav-group-label">ÇALIŞMA ALANI</div>
        <nav aria-label="Ana menü">
          {(
            [
              ["dashboard", LayoutDashboard, "Genel bakış"],
              ["create", Plus, "Yeni QR oluştur"],
              ["library", BookOpen, "Kitaplığım"],
              ["dynamic", Link2, "Dinamik bağlantılar"],
            ] as const
          ).map(([id, Icon, label]) => (
            <button
              key={id}
              className={`nav-item ${view === id ? "active" : ""}`}
              onClick={() => nav(id)}
            >
              <Icon size={19} />
              <span>{label}</span>
              {id === "dynamic" && dynamic.length > 0 && (
                <b>{dynamic.length}</b>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-help">
            <Sparkles size={18} />
            <strong>QR’ların, daima senin.</strong>
            <p>
              Statik kodlar çevrimdışı çalışır. Dinamik kodların hedefini
              dilediğinde değiştir.
            </p>
          </div>
          <button
            className={`nav-item ${view === "trash" ? "active" : ""}`}
            onClick={() => nav("trash")}
          >
            <Trash2 size={19} />
            Çöp kutusu
          </button>
          <button
            className={`nav-item ${view === "settings" ? "active" : ""}`}
            onClick={() => nav("settings")}
          >
            <Settings2 size={19} />
            Ayarlar
          </button>
          <div className="sidebar-profile">
            <div className="avatar">
              {data.profile.firstName.slice(0, 1).toLocaleUpperCase("tr")}
            </div>
            <div>
              <strong>
                {data.profile.firstName} {data.profile.lastName}
              </strong>
              <small>Kişisel çalışma alanı</small>
            </div>
          </div>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="topbar-context">
            Qrafter /{" "}
            {
              (
                {
                  dashboard: "Genel bakış",
                  create: "Yeni QR",
                  library: "Kitaplık",
                  dynamic: "Dinamik bağlantılar",
                  settings: "Ayarlar",
                  trash: "Çöp kutusu",
                } as Record<View, string>
              )[view]
            }
          </div>
          <div className="topbar-right">
            <span className="offline-pill">
              <span /> Yerel ve güvenli
            </span>
            <button
              className="icon-button"
              title="Ayarlar"
              onClick={() => nav("settings")}
            >
              <Settings2 size={19} />
            </button>
          </div>
        </header>
        <div className="content">
          {error && (
            <div className="alert error global">
              <span>{error}</span>
              <button aria-label="Hatayı kapat" onClick={() => setError("")}>
                <X size={17} />
              </button>
            </div>
          )}
          {notice && (
            <div className="toast">
              <Check size={18} />
              {notice}
            </div>
          )}
          {view === "dashboard" && (
            <>
              <div className="page-heading">
                <div>
                  <span className="micro-label">
                    {greeting.toLocaleUpperCase("tr")}
                  </span>
                  <h1>Hoş geldin, {data.profile.firstName}.</h1>
                  <p>
                    QR kodların ve bağlantıların tek bir yerde, kontrol sende.
                  </p>
                </div>
                <button
                  className="button primary"
                  onClick={() => nav("create")}
                >
                  <Plus size={19} /> Yeni QR oluştur
                </button>
              </div>
              <div className="hero-panel">
                <div className="hero-copy">
                  <span className="hero-kicker brand-wordmark">Qrafter</span>
                  <h2>
                    Bir fikirden,
                    <br />
                    kalıcı bir bağlantıya.
                  </h2>
                  <p>
                    İster statik bir QR Kod oluştur, ister basıldıktan sonra
                    bağlantısını güncelleyebileceğin dinamik bir QR hazırla.
                  </p>
                  <button
                    className="button light"
                    onClick={() => nav("create")}
                  >
                    Oluşturmaya başla <ArrowRight size={18} />
                  </button>
                </div>
                <div className="hero-visual">
                  <div className="hero-qr">
                    <QrCode size={168} strokeWidth={0.7} />
                  </div>
                  <div className="orbit orbit-one" />
                  <div className="orbit orbit-two" />
                </div>
              </div>
              <div className="stat-grid">
                <div className="stat">
                  <div className="stat-icon">
                    <QrCode size={20} />
                  </div>
                  <div>
                    <strong>{active.length}</strong>
                    <span>Toplam QR</span>
                  </div>
                </div>
                <div className="stat">
                  <div className="stat-icon cyan">
                    <Link2 size={20} />
                  </div>
                  <div>
                    <strong>{dynamic.length}</strong>
                    <span>Dinamik QR</span>
                  </div>
                </div>
                <div className="stat">
                  <div className="stat-icon green">
                    <Check size={20} />
                  </div>
                  <div>
                    <strong>
                      {dynamic.filter((q) => q.status === "published").length}
                    </strong>
                    <span>Yayında</span>
                  </div>
                </div>
              </div>
              <div className="section-heading">
                <div>
                  <h2>Son oluşturulanlar</h2>
                  <p>En son çalıştığın QR kodları</p>
                </div>
                <button className="text-link" onClick={() => nav("library")}>
                  Tümünü gör <ArrowRight size={17} />
                </button>
              </div>
              {active.length ? (
                <div className="recent-list">
                  {active.slice(0, 4).map((qr) => (
                    <button
                      className="recent-row"
                      key={qr.id}
                      onClick={() => {
                        setView("library");
                        void openRecord(qr);
                      }}
                    >
                      <QrArtwork value={qr.payload} design={qr.design} small />
                      <div className="recent-main">
                        <strong>{qr.title}</strong>
                        <span>
                          {qr.kind === "dynamic"
                            ? "Dinamik bağlantı"
                            : staticTypes.find((item) => item.id === qr.qrType)
                                ?.label || "Statik QR"}
                        </span>
                      </div>
                      <span className={`status-badge ${qr.status}`}>
                        {statusLabel(qr.status)}
                      </span>
                      <span className="row-date">
                        {formatted(qr.createdAt)}
                      </span>
                      <ArrowRight size={17} />
                    </button>
                  ))}
                </div>
              ) : (
                <div className="empty-state">
                  <QrCode size={34} />
                  <h3>İlk QR kodun burada görünecek.</h3>
                  <p>
                    Bir bağlantı, kartvizit veya Wi-Fi koduyla başlayabilirsin.
                  </p>
                  <button
                    className="button outline"
                    onClick={() => nav("create")}
                  >
                    İlk QR’ı oluştur
                  </button>
                </div>
              )}
            </>
          )}
          {view === "create" && (
            <div className="create-layout">
              <section className="create-left">
                <div className="page-heading compact">
                  <div>
                    <span className="micro-label">YENİ OLUŞTUR</span>
                    <h1>Yeni QR oluştur</h1>
                    <p>İçeriği seç, önizle ve kitaplığına kaydet.</p>
                  </div>
                </div>
                <div className="segmented">
                  <button
                    className={kind === "static" ? "active" : ""}
                    onClick={() => setKind("static")}
                  >
                    <QrCode size={18} /> Statik QR
                  </button>
                  <button
                    className={kind === "dynamic" ? "active" : ""}
                    onClick={() => setKind("dynamic")}
                  >
                    <Link2 size={18} /> Dinamik QR
                  </button>
                </div>
                <div className="form-section">
                  <div className="section-step">
                    <span>1</span>
                    <div>
                      <h2>
                        {kind === "static" ? "İçerik türü" : "Dinamik bağlantı"}
                      </h2>
                      <p>
                        {kind === "static"
                          ? "Ne paylaşmak istiyorsun?"
                          : "Basılı QR aynı kalır, hedefini sonradan değiştirebilirsin."}
                      </p>
                    </div>
                  </div>
                  {kind === "static" ? (
                    <div className="type-grid">
                      {staticTypes.map((item) => (
                        <button
                          key={item.id}
                          className={`type-card ${qrType === item.id ? "selected" : ""}`}
                          onClick={() => {
                            setQrType(item.id);
                            setFields({});
                          }}
                        >
                          <span>
                            {item.id === "wifi" ? (
                              <Wifi size={20} />
                            ) : item.id === "url" ? (
                              <Globe2 size={20} />
                            ) : item.id === "vcard" ? (
                              <BookOpen size={20} />
                            ) : (
                              <QrCode size={20} />
                            )}
                          </span>
                          <strong>{item.label}</strong>
                          <small>{item.hint}</small>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="inline-info">
                      <CircleHelp size={19} />
                      <span>
                        Qrafter, QR adresini senin için hazırlar. Bu ekranda
                        gördüğün adres, kod oluşturulduğunda etkinleşir.
                      </span>
                    </div>
                  )}
                </div>
                <div className="form-section">
                  <div className="section-step">
                    <span>2</span>
                    <div>
                      <h2>QR bilgileri</h2>
                      <p>Kitaplığında kolayca bulabileceğin bir ad ver.</p>
                    </div>
                  </div>
                  <div className="field-stack">
                    <label>
                      QR adı
                      <input
                        value={title}
                        maxLength={120}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="Örn. Kartvizitim"
                      />
                    </label>
                    {kind === "dynamic" ? (
                      <label>
                        Gideceği bağlantı
                        <input
                          type="url"
                          value={target}
                          onChange={(e) => setTarget(e.target.value)}
                          placeholder="https://ornek.com"
                        />
                      </label>
                    ) : (
                      <>
                        {(qrType === "url" ||
                          qrType === "text" ||
                          qrType === "email" ||
                          qrType === "phone" ||
                          qrType === "sms" ||
                          qrType === "whatsapp") && (
                          <label>
                            {
                              (
                                {
                                  url: "Web adresi",
                                  text: "Metin",
                                  email: "E-posta adresi",
                                  phone: "Telefon numarası",
                                  sms: "Telefon numarası",
                                  whatsapp: "Telefon numarası",
                                } as Record<string, string>
                              )[qrType]
                            }
                            {qrType === "text" ? (
                              <textarea
                                value={fields.value || ""}
                                onChange={(e) =>
                                  setField("value", e.target.value)
                                }
                                placeholder="Paylaşmak istediğin metni yaz"
                              />
                            ) : (
                              <input
                                value={fields.value || ""}
                                onChange={(e) =>
                                  setField("value", e.target.value)
                                }
                                placeholder={
                                  qrType === "url"
                                    ? "https://ornek.com"
                                    : qrType === "email"
                                      ? "merhaba@ornek.com"
                                      : "+90 555 000 00 00"
                                }
                              />
                            )}
                          </label>
                        )}
                        {qrType === "wifi" && (
                          <>
                            <label>
                              Ağ adı
                              <input
                                value={fields.ssid || ""}
                                onChange={(e) =>
                                  setField("ssid", e.target.value)
                                }
                                placeholder="Wi-Fi ağının adı"
                              />
                            </label>
                            <div className="two-fields">
                              <label>
                                Güvenlik
                                <select
                                  value={fields.security || "WPA"}
                                  onChange={(e) =>
                                    setField("security", e.target.value)
                                  }
                                >
                                  <option value="WPA">WPA / WPA2</option>
                                  <option value="WEP">WEP</option>
                                  <option value="nopass">Şifresiz</option>
                                </select>
                              </label>
                              <label>
                                Şifre
                                <input
                                  value={fields.password || ""}
                                  onChange={(e) =>
                                    setField("password", e.target.value)
                                  }
                                  placeholder="Ağ şifresi"
                                />
                              </label>
                            </div>
                            <label className="checkbox">
                              <input
                                type="checkbox"
                                checked={fields.hidden === "true"}
                                onChange={(e) =>
                                  setField("hidden", String(e.target.checked))
                                }
                              />{" "}
                              Gizli ağ
                            </label>
                          </>
                        )}
                        {qrType === "vcard" && (
                          <>
                            <div className="two-fields">
                              <label>
                                Ad
                                <input
                                  value={fields.first || ""}
                                  onChange={(e) =>
                                    setField("first", e.target.value)
                                  }
                                />
                              </label>
                              <label>
                                Soyad
                                <input
                                  value={fields.last || ""}
                                  onChange={(e) =>
                                    setField("last", e.target.value)
                                  }
                                />
                              </label>
                            </div>
                            <label>
                              Şirket
                              <input
                                value={fields.company || ""}
                                onChange={(e) =>
                                  setField("company", e.target.value)
                                }
                              />
                            </label>
                            <div className="two-fields">
                              <label>
                                Telefon
                                <input
                                  value={fields.phone || ""}
                                  onChange={(e) =>
                                    setField("phone", e.target.value)
                                  }
                                />
                              </label>
                              <label>
                                E-posta
                                <input
                                  type="email"
                                  value={fields.email || ""}
                                  onChange={(e) =>
                                    setField("email", e.target.value)
                                  }
                                />
                              </label>
                            </div>
                            <label>
                              Web sitesi
                              <input
                                value={fields.website || ""}
                                onChange={(e) =>
                                  setField("website", e.target.value)
                                }
                              />
                            </label>
                          </>
                        )}
                      </>
                    )}
                  </div>
                </div>
                <div className="form-section design-section">
                  <div className="section-step">
                    <span>3</span>
                    <div>
                      <h2>QR yoğunluğu</h2>
                      <p>
                        Kaydırıcıyı hareket ettirerek QR matrisinin nokta
                        sayısını ayarla.
                      </p>
                    </div>
                  </div>
                  <DensitySlider
                    id="create-density"
                    value={Number(design.density)}
                    onChange={(density) =>
                      setDesign((old) => ({ ...old, density }))
                    }
                  />
                  <p className="design-footnote">
                    {moduleCount
                      ? `Bu içerik için ${moduleCount} × ${moduleCount} noktalı matris.`
                      : kind === "dynamic"
                        ? "QR adını yazınca gerçek matris boyutu görünür."
                        : "İçerik girince gerçek matris boyutu görünür."}{" "}
                    Uzun içerikler daha yoğun bir QR gerektirebilir.
                  </p>
                </div>
                <div className="form-section design-section">
                  <div className="section-step">
                    <span>4</span>
                    <div>
                      <h2>Görünümü özelleştir</h2>
                      <p>
                        Modeli, köşeleri ve renkleri seç. Önizleme anında
                        güncellenir.
                      </p>
                    </div>
                  </div>
                  <div className="design-group">
                    <div className="design-group-heading">
                      <strong>Model</strong>
                      <span>İç noktaların biçimi</span>
                    </div>
                    <div
                      className="shape-options"
                      role="group"
                      aria-label="Model biçimi"
                    >
                      {(
                        [
                          ["square", "Kare"],
                          ["rounded", "Yuvarlak"],
                          ["dots", "Nokta"],
                          ["diamond", "Elmas"],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          aria-label={label}
                          aria-pressed={design.moduleShape === id}
                          className={`shape-option ${design.moduleShape === id ? "selected" : ""}`}
                          onClick={() =>
                            setDesign((old) => ({ ...old, moduleShape: id }))
                          }
                        >
                          <span
                            className={`shape-sample ${id}`}
                            aria-hidden="true"
                          >
                            {Array.from({ length: 9 }, (_, i) => (
                              <i key={i} />
                            ))}
                          </span>
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>
                    <div className="color-grid">
                      {(
                        [
                          ["foreground", "Nokta rengi"],
                          ["background", "Arka plan"],
                        ] as const
                      ).map(([key, label]) => (
                        <label className="color-field" key={key}>
                          {label}
                          <span className="color-control">
                            <span>{design[key]}</span>
                            <input
                              type="color"
                              aria-label={label}
                              value={design[key]}
                              onChange={(e) =>
                                setDesign((old) => ({
                                  ...old,
                                  [key]: e.target.value.toUpperCase(),
                                }))
                              }
                            />
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="design-group">
                    <div className="design-group-heading">
                      <strong>Köşeler</strong>
                      <span>Üç tarama işaretinin çerçevesi</span>
                    </div>
                    <div
                      className="shape-options"
                      role="group"
                      aria-label="Köşe biçimi"
                    >
                      {(
                        [
                          ["square", "Kare"],
                          ["rounded", "Yuvarlak"],
                          ["circle", "Daire"],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          aria-label={label}
                          aria-pressed={design.cornerShape === id}
                          className={`shape-option ${design.cornerShape === id ? "selected" : ""}`}
                          onClick={() =>
                            setDesign((old) => ({ ...old, cornerShape: id }))
                          }
                        >
                          <span
                            className={`corner-sample ${id}`}
                            aria-hidden="true"
                          >
                            <i />
                          </span>
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>
                    <div className="color-grid">
                      {(
                        [
                          ["cornerOuter", "Köşe çerçevesi"],
                          ["cornerInner", "Köşe merkezi"],
                        ] as const
                      ).map(([key, label]) => (
                        <label className="color-field" key={key}>
                          {label}
                          <span className="color-control">
                            <span>{design[key]}</span>
                            <input
                              type="color"
                              aria-label={label}
                              value={design[key]}
                              onChange={(e) =>
                                setDesign((old) => ({
                                  ...old,
                                  [key]: e.target.value.toUpperCase(),
                                }))
                              }
                            />
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                  <div
                    className={`contrast-note ${weakContrast ? "warning" : ""}`}
                    role="status"
                  >
                    <CircleHelp size={17} />
                    {weakContrast
                      ? "Renkler arasında yeterli kontrast yok. QR okumaları güvenilir olmayabilir; kaydetmek için renkleri değiştir."
                      : "En iyi tarama sonucu için koyu model ve açık arka plan kullan. Baskıdan önce QR’ı telefonla test et."}
                  </div>
                </div>
                <div className="create-actions">
                  <button
                    className="button primary"
                    disabled={busy || (kind === "dynamic" && !data.hosting)}
                    onClick={() => void create()}
                  >
                    {busy ? (
                      <LoaderCircle className="spin" size={18} />
                    ) : (
                      <Plus size={18} />
                    )}{" "}
                    QR’ı oluştur
                  </button>
                  {kind === "dynamic" && !data.hosting && (
                    <button
                      className="text-link"
                      onClick={() => nav("settings")}
                    >
                      Önce dinamik kurulumu yap <ArrowRight size={16} />
                    </button>
                  )}
                </div>
              </section>
              <aside className="preview-column">
                <div className="preview-card">
                  <div className="preview-title">
                    <span>CANLI ÖNİZLEME</span>
                    <span className="preview-dot" />
                  </div>
                  <div className="preview-stage">
                    {previewPayload ? (
                      <QrArtwork value={previewPayload} design={design} />
                    ) : (
                      <div className="preview-placeholder">
                        <QrCode size={88} strokeWidth={0.8} />
                        <span>
                          {kind === "dynamic"
                            ? "QR adını yazınca kodun burada görünür"
                            : "İçerik girdikçe QR burada görünür"}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="preview-caption">
                    <strong>{title || "Yeni QR kodun"}</strong>
                    <span>
                      {kind === "dynamic"
                        ? "Dinamik · Değiştirilebilir hedef"
                        : "Statik · Kalıcı içerik"}
                    </span>
                  </div>
                  {kind === "dynamic" && dynamicPreview && (
                    <div className="preview-address">
                      <span>QR’da yer alacak adres</span>
                      <code>{dynamicPreview}</code>
                      <small>Oluşturana kadar bu adres etkin değildir.</small>
                    </div>
                  )}
                </div>
                <div className="preview-tip">
                  <ShieldCheck size={18} />
                  <p>
                    Statik QR kodlar uygulama silinse bile çalışır. Dinamik
                    QR’lar Qrafter yönlendirme hizmetine ve internete bağlıdır.
                  </p>
                </div>
              </aside>
            </div>
          )}
          {(view === "library" || view === "dynamic" || view === "trash") && (
            <>
              <div className="page-heading">
                <div>
                  <span className="micro-label">
                    {view === "dynamic" ? "BAĞLANTILAR" : "ARŞİV"}
                  </span>
                  <h1>
                    {view === "dynamic"
                      ? "Dinamik bağlantılar"
                      : view === "trash"
                        ? "Çöp kutusu"
                        : "Kitaplığım"}
                  </h1>
                  <p>
                    {view === "trash"
                      ? "Silinen kodları geri yükleyebilir veya kalıcı olarak silebilirsin."
                      : "Oluşturduğun tüm QR kodlar burada."}
                  </p>
                </div>
                <button
                  className="button primary"
                  onClick={() => nav("create")}
                >
                  <Plus size={18} /> Yeni QR
                </button>
              </div>
              {view !== "trash" && (
                <div className="library-toolbar">
                  <div className="search-box">
                    <Search size={19} />
                    <input
                      aria-label="QR kodlarda ara"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="QR kodlarında ara..."
                    />
                  </div>
                  {view === "library" && (
                    <div className="filter-tabs">
                      {(["all", "static", "dynamic", "favorite"] as const).map(
                        (id) => (
                          <button
                            key={id}
                            className={filter === id ? "active" : ""}
                            onClick={() => setFilter(id)}
                          >
                            {
                              {
                                all: "Tümü",
                                static: "Statik",
                                dynamic: "Dinamik",
                                favorite: "Favoriler",
                              }[id]
                            }
                          </button>
                        ),
                      )}
                    </div>
                  )}
                </div>
              )}
              <div className="library-grid">
                {(view === "trash"
                  ? data.records.filter((qr) => qr.deletedAt)
                  : view === "dynamic"
                    ? matches.filter((qr) => qr.kind === "dynamic")
                    : matches
                ).map((qr) => (
                  <button
                    key={qr.id}
                    className={`library-card ${selected === qr.id ? "selected" : ""}`}
                    onClick={() => void openRecord(qr)}
                  >
                    <div className="card-top">
                      <span className={`kind-tag ${qr.kind}`}>
                        {qr.kind === "dynamic" ? "Dinamik" : "Statik"}
                      </span>
                      <span className="card-date">
                        {formatted(qr.createdAt)}
                      </span>
                    </div>
                    <QrArtwork value={qr.payload} design={qr.design} small />
                    <div className="card-bottom">
                      <strong>{qr.title}</strong>
                      <span>
                        {qr.kind === "dynamic" ? qr.target : qr.payload}
                      </span>
                    </div>
                    <div className="card-footer">
                      {view === "trash" ? (
                        <>
                          <span className="trash-card-action">
                            Geri yükle veya sil
                          </span>
                          <ArrowRight size={17} />
                        </>
                      ) : (
                        <>
                          <span className={`status-badge ${qr.status}`}>
                            {statusLabel(qr.status)}
                          </span>
                          <ArrowRight size={17} />
                        </>
                      )}
                    </div>
                  </button>
                ))}
              </div>
              {(view === "trash"
                ? data.records.filter((qr) => qr.deletedAt)
                : view === "dynamic"
                  ? matches.filter((qr) => qr.kind === "dynamic")
                  : matches
              ).length === 0 && (
                <div className="empty-state">
                  <QrCode size={34} />
                  <h3>
                    {view === "trash"
                      ? "Çöp kutusu boş."
                      : "Burada henüz QR kodu yok."}
                  </h3>
                  <p>
                    {view === "trash"
                      ? "Silinen kodlar burada görünür."
                      : "Yeni bir kod oluşturduğunda burada görünecek."}
                  </p>
                  {view !== "trash" && (
                    <button
                      className="button outline"
                      onClick={() => nav("create")}
                    >
                      QR oluştur
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          {view === "settings" && (
            <>
              <div className="page-heading">
                <div>
                  <span className="micro-label">TERCİHLER</span>
                  <h1>Ayarlar</h1>
                  <p>Profilini, dinamik QR hizmetini ve oluşturma tercihlerini yönet.</p>
                </div>
              </div>
              <div className="settings-layout">
                <section className="settings-panel">
                  <div className="panel-heading">
                    <div className="panel-icon">
                      <Globe2 size={21} />
                    </div>
                    <div>
                      <h2>Dinamik QR hizmeti</h2>
                      <p>
                        Bağlantı değişikliklerini ve okutma sayılarını tek yerde yönet.
                      </p>
                    </div>
                  </div>
                  {data.hosting?.owner === "Qrafter" ? (
                    <div className="connected-box">
                      <div>
                        <Check size={19} />
                        <strong>Qrafter yönlendirme hizmeti etkin</strong>
                      </div>
                      <span>{data.hosting.baseUrl}</span>
                      <small>
                        QR okutulduğunda bağlantı doğrudan hedefine yönlenir.
                        Okutma sayıları QR detayında görünür.
                      </small>
                    </div>
                  ) : data.hosting ? (
                    <div className="connected-box">
                      <div>
                        <Check size={19} />
                        <strong>
                          {data.hosting.owner} / {data.hosting.repo}
                        </strong>
                      </div>
                      <span>{data.hosting.baseUrl}</span>
                      <small>
                        {data.hosting.connected
                          ? "GitHub anahtarı Windows kimlik kasasında saklanıyor."
                          : "Anahtar bulunamadı; yeniden bağlanman gerek."}
                      </small>
                    </div>
                  ) : (
                    <div className="inline-info">
                      <CircleHelp size={19} />
                      <span>
                        Merkezi yönlendirme hizmeti henüz yayımlanmadı. Hizmet
                        etkinleştiğinde dinamik QR oluşturmak için GitHub hesabı
                        veya erişim anahtarı gerekmeyecek.
                      </span>
                    </div>
                  )}
                  {data.hosting?.owner !== "Qrafter" && data.hosting && <>
                  <label>
                    GitHub erişim anahtarı
                    <input
                      type="password"
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                      placeholder="github_pat_..."
                      autoComplete="off"
                    />
                  </label>
                  <div className="settings-actions">
                    <button
                      className="button primary"
                      disabled={busy || !token}
                      onClick={() =>
                        void run(async () => {
                          await invoke("connect_github", { token });
                          setToken("");
                        }, "GitHub Pages bağlandı.")
                      }
                    >
                      {busy ? (
                        <LoaderCircle className="spin" size={17} />
                      ) : (
                        <Link2 size={17} />
                      )}{" "}
                      {data.hosting ? "Yeniden bağlan" : "GitHub’a bağlan"}
                    </button>
                    <button
                      className="text-link"
                      onClick={() =>
                        void openUrl(
                          "https://github.com/settings/personal-access-tokens/new",
                        )
                      }
                    >
                      Anahtar oluştur <ExternalLink size={15} />
                    </button>
                  </div>
                  <p className="fine-print">
                    Depo herkese açık olur; hedef bağlantılar da depoda
                    görülebilir. GitHub Pages değişiklikleri yayımlamak için 10
                    dakikaya kadar sürebilir. GitHub’ın ücretsiz hizmet
                    koşulları değişebilir.
                  </p>
                  </>}
                </section>
                <section className="settings-panel">
                  <div className="panel-heading">
                    <div className="panel-icon">
                      <ShieldCheck size={21} />
                    </div>
                    <div>
                      <h2>Profilin ve verilerin</h2>
                      <p>
                        Bilgilerin bu bilgisayardaki yerel SQLite veritabanında
                        tutulur.
                      </p>
                    </div>
                  </div>
                  <div className="field-stack">
                    <div className="two-fields">
                      <label>
                        Ad
                        <input
                          maxLength={80}
                          value={profileForm.firstName}
                          onChange={(e) =>
                            setProfileForm({
                              ...profileForm,
                              firstName: e.target.value,
                            })
                          }
                        />
                      </label>
                      <label>
                        Soyad
                        <input
                          maxLength={80}
                          value={profileForm.lastName}
                          onChange={(e) =>
                            setProfileForm({
                              ...profileForm,
                              lastName: e.target.value,
                            })
                          }
                        />
                      </label>
                    </div>
                    <label>
                      Doğum tarihi
                      <input
                        type="date"
                        max={new Date().toISOString().slice(0, 10)}
                        value={profileForm.birthDate}
                        onChange={(e) =>
                          setProfileForm({
                            ...profileForm,
                            birthDate: e.target.value,
                          })
                        }
                      />
                    </label>
                    <button
                      className="button outline"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          () => invoke("save_profile", { p: profileForm }),
                          "Profil güncellendi.",
                        )
                      }
                    >
                      Profili kaydet
                    </button>
                  </div>
                  <div className="data-row">
                    <span>QR sayısı</span>
                    <strong>{active.length}</strong>
                  </div>
                  <div className="data-row">
                    <span>Hesap girişi</span>
                    <strong>Gerekmez</strong>
                  </div>
                </section>
                <section className="settings-panel preferences-panel">
                  <div className="panel-heading">
                    <div className="panel-icon">
                      <Settings2 size={21} />
                    </div>
                    <div>
                      <h2>Yeni QR varsayılanları</h2>
                      <p>
                        Yeni kod oluştururken bu seçenekler hazır gelir. Kayıtlı
                        kodlar değişmez.
                      </p>
                    </div>
                  </div>
                  <div className="preferences-grid">
                    <div>
                      <DensitySlider
                        id="default-density"
                        value={preferences.density}
                        onChange={(density) => {
                          setPreferences((old) => ({ ...old, density }));
                          setDesign((old) => ({ ...old, density }));
                        }}
                      />
                    </div>
                    <label>
                      Varsayılan model
                      <select
                        value={preferences.moduleShape}
                        onChange={(event) => {
                          const moduleShape = event.target
                            .value as QrDesign["moduleShape"];
                          setPreferences((old) => ({ ...old, moduleShape }));
                          setDesign((old) => ({ ...old, moduleShape }));
                        }}
                      >
                        <option value="square">Kare</option>
                        <option value="rounded">Yuvarlak</option>
                        <option value="dots">Nokta</option>
                        <option value="diamond">Elmas</option>
                      </select>
                    </label>
                  </div>
                  <p className="preference-note">
                    <Check size={15} /> Tercihler bu cihazda otomatik
                    kaydedilir.
                  </p>
                </section>
                <section className="settings-panel developer-panel">
                  <div className="panel-heading">
                    <div className="panel-icon">
                      <Sparkles size={21} />
                    </div>
                    <div>
                      <h2>Qrafter hakkında</h2>
                      <p>Sade, yerel ve herkes için erişilebilir.</p>
                    </div>
                  </div>
                  <p className="developer-credit">
                    Siyami Mert ATAK tarafından geliştirilmiştir.
                  </p>
                  <div className="data-row">
                    <span>E-posta</span>
                    <a href="mailto:siyamimerta@gmail.com">
                      siyamimerta@gmail.com
                    </a>
                  </div>
                </section>
              </div>
            </>
          )}
        </div>
      </main>
      {current &&
        (view === "library" || view === "dynamic" || view === "trash") && (
          <div className="detail-overlay" onClick={() => setSelected(null)}>
            <aside
              className="detail-drawer"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="drawer-head">
                <span>QR DETAYLARI</span>
                <button
                  className="icon-button"
                  aria-label="Detayı kapat"
                  onClick={() => setSelected(null)}
                >
                  <X size={20} />
                </button>
              </div>
              <div className="drawer-qr">
                <QrArtwork value={current.payload} design={current.design} />
              </div>
              <div className="drawer-title">
                <span className={`kind-tag ${current.kind}`}>
                  {current.kind === "dynamic" ? "Dinamik QR" : "Statik QR"}
                </span>
                <h2>{current.title}</h2>
                <p>{formatted(current.createdAt)} tarihinde oluşturuldu</p>
              </div>
              <div className="drawer-section">
                <h3>QR içeriği</h3>
                <div className="payload-box">
                  {current.payload}
                  <button
                    title="Kopyala"
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(current.payload)
                        .then(() => setNotice("Bağlantı kopyalandı."))
                    }
                  >
                    <Copy size={17} />
                  </button>
                </div>
              </div>
              {current.kind === "dynamic" && (
                <>
                  <div className="drawer-section">
                    <h3>Hedef bağlantı</h3>
                    <input
                      type="url"
                      value={editTarget}
                      onChange={(e) => setEditTarget(e.target.value)}
                    />
                    <button
                      className="button primary wide"
                      disabled={busy || editTarget === current.target}
                      onClick={() =>
                        void run(async () => {
                          await invoke("update_target", {
                            id: current.id,
                            target: editTarget,
                          });
                          await invoke("publish_qr", { id: current.id });
                          setHistory(
                            await invoke("link_history", { id: current.id }),
                          );
                          setScanCount(
                            await invoke<number | null>("get_scan_count", {
                              id: current.id,
                            }),
                          );
                        }, "Yeni hedef bağlantı kaydedildi.")
                      }
                    >
                      Hedefi güncelle <RefreshCw size={17} />
                    </button>
                  </div>
                  <div className="drawer-section">
                    <div className="drawer-section-title">
                      <h3>Okutma sayısı</h3>
                      <strong>{scanCount === null ? "Ölçüm yok" : scanCount}</strong>
                    </div>
                    <p className="fine-print">
                      {scanCount === null
                        ? "Bu QR, okutma analitiği etkinleştirilmeden oluşturulmuş."
                        : "Toplam yönlendirme isteği. QR önizlemeleri ve otomatik tarayıcılar da sayılabilir."}
                    </p>
                    {scanCount !== null && (
                      <button
                        className="button outline wide"
                        onClick={() =>
                          void invoke<number | null>("get_scan_count", {
                            id: current.id,
                          })
                            .then(setScanCount)
                            .catch((failure) => setError(String(failure)))
                        }
                      >
                        Sayıyı yenile <RefreshCw size={16} />
                      </button>
                    )}
                  </div>
                  <div className="drawer-section">
                    <div className="drawer-section-title">
                      <h3>Yayın durumu</h3>
                      <span className={`status-badge ${current.status}`}>
                        {statusLabel(current.status)}
                      </span>
                    </div>
                    <button
                      className="button outline wide"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          if (current.status === "pending")
                            await invoke("publish_qr", { id: current.id });
                          else {
                            const published = await invoke<boolean>(
                              "check_publication",
                              { id: current.id },
                            );
                            setNotice(
                              published
                                ? "Yönlendirme yayında."
                                : "Yayın henüz güncelleniyor.",
                            );
                          }
                        })
                      }
                    >
                      Yayını kontrol et
                    </button>
                  </div>
                  {history.length > 0 && (
                    <div className="drawer-section">
                      <h3>Hedef geçmişi</h3>
                      {history.map(([old, next, date], index) => (
                        <div className="history-row" key={date + index}>
                          <span>{formatted(date)}</span>
                          <strong>{next}</strong>
                          <button onClick={() => setEditTarget(old)}>
                            Önceki hedefi kullan
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
              <div className="drawer-actions">
                <button
                  className="button outline"
                  onClick={() =>
                    void run(() => exportQr(current, "svg"), "SVG kaydedildi.")
                  }
                >
                  <Download size={17} /> SVG
                </button>
                <button
                  className="button outline"
                  onClick={() =>
                    void run(() => exportQr(current, "png"), "PNG kaydedildi.")
                  }
                >
                  <Download size={17} /> PNG
                </button>
                <button
                  className="icon-button"
                  title="Favori"
                  onClick={() =>
                    void run(() =>
                      invoke("set_favorite", {
                        id: current.id,
                        favorite: !current.favorite,
                      }),
                    )
                  }
                >
                  <Heart
                    size={19}
                    fill={current.favorite ? "currentColor" : "none"}
                  />
                </button>
              </div>
              {current.deletedAt ? (
                <div className="trash-actions">
                  <button
                    className="button restore-button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await invoke("trash_qr", {
                          id: current.id,
                          restore: true,
                        });
                        setSelected(null);
                      }, "QR kitaplığına geri yüklendi.")
                    }
                  >
                    <RefreshCw size={17} /> Kitaplığa geri yükle
                  </button>
                  <button
                    className="button permanent-delete-button"
                    disabled={busy}
                    onClick={() => {
                      setError("");
                      setPermanentDeleteId(current.id);
                    }}
                  >
                    <Trash2 size={17} /> Kalıcı olarak sil
                  </button>
                  <p>
                    Kalıcı silme geri alınamaz.
                    {current.kind === "dynamic"
                      ? " Yayımlanmış yönlendirme de kaldırılır."
                      : ""}
                  </p>
                </div>
              ) : (
                <button
                  className="button move-to-trash"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await invoke("trash_qr", {
                        id: current.id,
                        restore: false,
                      });
                      setSelected(null);
                    }, "QR çöp kutusuna taşındı.")
                  }
                >
                  <Trash2 size={17} /> Çöp kutusuna taşı
                </button>
              )}
            </aside>
          </div>
        )}
      {permanentDeleteId &&
        (() => {
          const record = data.records.find((qr) => qr.id === permanentDeleteId);
          if (!record) return null;
          return (
            <div className="confirm-overlay" role="presentation">
              <div
                className="confirm-dialog"
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="delete-title"
                aria-describedby="delete-description"
              >
                <div className="confirm-icon">
                  <Trash2 size={24} />
                </div>
                <h2 id="delete-title">QR kalıcı olarak silinsin mi?</h2>
                <p id="delete-description">
                  <strong>{record.title}</strong> ve kayıtlı bilgileri bu
                  cihazdan silinecek. Bu işlem geri alınamaz.
                  {record.kind === "dynamic"
                    ? " GitHub Pages yönlendirmesi de kaldırılacak; basılmış QR bir süre sonra çalışmayacak."
                    : ""}
                </p>
                {error && <div className="alert error">{error}</div>}
                <div className="confirm-actions">
                  <button
                    className="button outline"
                    autoFocus
                    disabled={busy}
                    onClick={() => {
                      setPermanentDeleteId(null);
                      setError("");
                    }}
                  >
                    Vazgeç
                  </button>
                  <button
                    className="button permanent-delete-button filled"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await invoke("delete_qr_permanently", {
                          id: record.id,
                        });
                        setSelected(null);
                        setPermanentDeleteId(null);
                      }, "QR kalıcı olarak silindi.")
                    }
                  >
                    {busy ? (
                      <LoaderCircle className="spin" size={17} />
                    ) : (
                      <Trash2 size={17} />
                    )}{" "}
                    Evet, kalıcı sil
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
    </div>
  );
}
export default App;
