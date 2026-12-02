use base64::Engine;
use keyring::Entry;
use rand::Rng;
use reqwest::{Method, StatusCode, blocking::Client};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::{fs, sync::Mutex, time::Duration};
use tauri::{Manager, State};
use url::Url;

const REDIRECT_SERVICE_URL: Option<&str> = option_env!("QRAFTER_REDIRECT_URL");
const LEGACY_REDIRECT_SERVICE_URL: &str = "https://qrafter-redirect.siyamimerta.workers.dev";

struct Database(Mutex<Connection>);
type Result<T> = std::result::Result<T, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn db<'a>(s: &'a State<'_, Database>) -> Result<std::sync::MutexGuard<'a, Connection>> {
    s.0.lock().map_err(err)
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Profile {
    first_name: String,
    last_name: String,
    birth_date: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Qr {
    id: String,
    title: String,
    kind: String,
    qr_type: String,
    payload: String,
    target: Option<String>,
    short_code: Option<String>,
    status: String,
    created_at: String,
    deleted_at: Option<String>,
    favorite: bool,
    design: QrDesign,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct QrDesign {
    density: QrDensity,
    module_shape: String,
    corner_shape: String,
    foreground: String,
    background: String,
    corner_outer: String,
    corner_inner: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(untagged)]
enum QrDensity {
    Level(u8),
    Legacy(String),
}
impl Default for QrDesign {
    fn default() -> Self {
        Self {
            density: QrDensity::Level(0),
            module_shape: "square".into(),
            corner_shape: "rounded".into(),
            foreground: "#17213A".into(),
            background: "#FFFFFF".into(),
            corner_outer: "#17213A".into(),
            corner_inner: "#17213A".into(),
        }
    }
}
fn valid_design(design: &QrDesign) -> Result<()> {
    let valid_density = match &design.density {
        QrDensity::Level(value) => *value <= 7,
        QrDensity::Legacy(value) => matches!(value.as_str(), "easy" | "medium" | "hard"),
    };
    if !valid_density
        || !matches!(
            design.module_shape.as_str(),
            "square" | "rounded" | "dots" | "diamond"
        )
        || !matches!(
            design.corner_shape.as_str(),
            "square" | "rounded" | "circle"
        )
        || [
            &design.foreground,
            &design.background,
            &design.corner_outer,
            &design.corner_inner,
        ]
        .iter()
        .any(|color| {
            color.len() != 7
                || !color.starts_with('#')
                || !color[1..].bytes().all(|b| b.is_ascii_hexdigit())
        })
    {
        return Err("Geçersiz QR tasarımı.".into());
    }
    Ok(())
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Hosting {
    owner: String,
    repo: String,
    base_url: String,
    connected: bool,
}
#[derive(Serialize)]
struct Snapshot {
    profile: Option<Profile>,
    records: Vec<Qr>,
    hosting: Option<Hosting>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewQr {
    title: String,
    kind: String,
    qr_type: String,
    payload: String,
    target: Option<String>,
    preview_code: Option<String>,
    design: QrDesign,
}

fn valid_url(value: &str) -> Result<()> {
    let u = Url::parse(value).map_err(|_| "Geçerli bir bağlantı girin.".to_string())?;
    if !matches!(u.scheme(), "http" | "https") || u.host_str().is_none() {
        return Err("Yalnızca http ve https bağlantıları kullanılabilir.".into());
    }
    Ok(())
}
fn credential() -> Result<Entry> {
    Entry::new("Qrafter", "github-token").map_err(err)
}
fn link_credential(code: &str) -> Result<Entry> {
    Entry::new("Qrafter", &format!("dynamic-link-{code}")).map_err(err)
}
fn redirect_service_url() -> Result<Url> {
    let value =
        REDIRECT_SERVICE_URL.ok_or("Qrafter dinamik QR hizmeti henüz etkinleştirilmedi.")?;
    let mut url = Url::parse(value).map_err(err)?;
    if url.scheme() != "https" || url.host_str().is_none() {
        return Err("Dinamik QR hizmet adresi geçerli bir HTTPS adresi değil.".into());
    }
    url.set_path("");
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}
fn is_worker_link(payload: &str) -> bool {
    [REDIRECT_SERVICE_URL, Some(LEGACY_REDIRECT_SERVICE_URL)]
        .into_iter()
        .flatten()
        .any(|service| payload.starts_with(&format!("{}/", service.trim_end_matches('/'))))
}
fn worker_api(
    method: Method,
    path: &str,
    token: Option<&str>,
    body: Option<serde_json::Value>,
) -> Result<serde_json::Value> {
    let base = redirect_service_url()?;
    let mut url = base;
    url.set_path(path);
    let mut request = client()?
        .request(method, url)
        .header("Accept", "application/json");
    if let Some(token) = token {
        request = request.bearer_auth(token);
    }
    if let Some(body) = body {
        request = request.json(&body);
    }
    let response = request
        .send()
        .map_err(|_| "Qrafter dinamik hizmetine ulaşılamadı.".to_string())?;
    let status = response.status();
    if status == StatusCode::NO_CONTENT {
        return Ok(serde_json::json!({}));
    }
    let data: serde_json::Value = response
        .json()
        .map_err(|_| "Qrafter hizmetinden geçersiz yanıt alındı.".to_string())?;
    if !status.is_success() {
        return Err(data["error"]
            .as_str()
            .unwrap_or("Dinamik QR işlemi tamamlanamadı.")
            .to_string());
    }
    Ok(data)
}
fn qr_from_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Qr> {
    Ok(Qr {
        id: r.get(0)?,
        title: r.get(1)?,
        kind: r.get(2)?,
        qr_type: r.get(3)?,
        payload: r.get(4)?,
        target: r.get(5)?,
        short_code: r.get(6)?,
        status: r.get(7)?,
        created_at: r.get(8)?,
        deleted_at: r.get(9)?,
        favorite: r.get::<_, i64>(10)? != 0,
        design: serde_json::from_str(&r.get::<_, String>(11)?).unwrap_or_default(),
    })
}
#[tauri::command]
fn get_snapshot(s: State<'_, Database>) -> Result<Snapshot> {
    let c = db(&s)?;
    let profile = c
        .query_row(
            "SELECT first_name,last_name,birth_date FROM profile WHERE id=1",
            [],
            |r| {
                Ok(Profile {
                    first_name: r.get(0)?,
                    last_name: r.get(1)?,
                    birth_date: r.get(2)?,
                })
            },
        )
        .optional()
        .map_err(err)?;
    let mut q=c.prepare("SELECT id,title,kind,qr_type,payload,target,short_code,status,created_at,deleted_at,favorite,design_json FROM qr_codes ORDER BY created_at DESC").map_err(err)?;
    let records = q
        .query_map([], qr_from_row)
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    let legacy_hosting = c
        .query_row(
            "SELECT owner,repo,base_url FROM hosting WHERE id=1",
            [],
            |r| {
                Ok(Hosting {
                    owner: r.get(0)?,
                    repo: r.get(1)?,
                    base_url: r.get(2)?,
                    connected: credential()
                        .and_then(|e| e.get_password().map_err(err))
                        .is_ok(),
                })
            },
        )
        .optional()
        .map_err(err)?;
    let hosting = if let Some(url) = REDIRECT_SERVICE_URL {
        Some(Hosting {
            owner: "Qrafter".into(),
            repo: "Yönlendirme hizmeti".into(),
            base_url: url.trim_end_matches('/').into(),
            connected: true,
        })
    } else {
        legacy_hosting
    };
    Ok(Snapshot {
        profile,
        records,
        hosting,
    })
}
#[tauri::command]
fn save_profile(s: State<'_, Database>, p: Profile) -> Result<()> {
    let first = p.first_name.trim();
    let last = p.last_name.trim();
    if first.is_empty() || last.is_empty() || first.len() > 80 || last.len() > 80 {
        return Err("Ad ve soyad 1–80 karakter olmalıdır.".into());
    }
    let date = chrono::NaiveDate::parse_from_str(&p.birth_date, "%Y-%m-%d")
        .map_err(|_| "Geçerli bir doğum tarihi girin.".to_string())?;
    if date > chrono::Utc::now().date_naive() {
        return Err("Doğum tarihi gelecekte olamaz.".into());
    }
    let mut c = db(&s)?;
    let tx = c.transaction().map_err(err)?;
    tx.execute("INSERT INTO profile VALUES(1,?1,?2,?3) ON CONFLICT(id) DO UPDATE SET first_name=excluded.first_name,last_name=excluded.last_name,birth_date=excluded.birth_date",params![first,last,p.birth_date]).map_err(err)?;
    tx.commit().map_err(err)
}
#[tauri::command]
fn create_qr(s: State<'_, Database>, input: NewQr) -> Result<String> {
    valid_design(&input.design)?;
    let title = input.title.trim();
    if title.is_empty() || title.len() > 120 {
        return Err("Başlık 1–120 karakter olmalıdır.".into());
    }
    if !matches!(input.kind.as_str(), "static" | "dynamic") {
        return Err("Geçersiz QR türü.".into());
    }
    if input.kind == "dynamic" {
        valid_url(input.target.as_deref().unwrap_or(""))?
    } else if input.payload.is_empty() || input.payload.len() > 4000 {
        return Err("QR içeriği 1–4000 karakter olmalıdır.".into());
    }
    let mut worker_link: Option<(String, String, String)> = None;
    if input.kind == "dynamic" && REDIRECT_SERVICE_URL.is_some() {
        let result = worker_api(
            Method::POST,
            "/api/links",
            None,
            Some(serde_json::json!({"target":input.target,"code":input.preview_code})),
        )?;
        let code = result["code"]
            .as_str()
            .ok_or("Dinamik QR kodu alınamadı.")?
            .to_string();
        let payload = result["payload"]
            .as_str()
            .ok_or("Dinamik QR adresi alınamadı.")?
            .to_string();
        let token = result["editToken"]
            .as_str()
            .ok_or("Dinamik QR yönetim anahtarı alınamadı.")?
            .to_string();
        link_credential(&code)?.set_password(&token).map_err(err)?;
        worker_link = Some((code, payload, token));
    }
    let mut c = db(&s)?;
    let base: Option<String> = c
        .query_row("SELECT base_url FROM hosting WHERE id=1", [], |r| r.get(0))
        .optional()
        .map_err(err)?;
    if input.kind == "dynamic" && base.is_none() && worker_link.is_none() {
        return Err("Qrafter dinamik yönlendirme hizmeti henüz etkinleştirilmedi.".into());
    }
    let id = uuid::Uuid::new_v4().to_string();
    let code = if let Some((code, _, _)) = worker_link.as_ref() {
        Some(code.clone())
    } else if input.kind == "dynamic" {
        let alphabet = b"23456789abcdefghjkmnpqrstuvwxyz";
        Some(loop {
            let candidate: String = (0..8)
                .map(|_| alphabet[rand::rng().random_range(0..alphabet.len())] as char)
                .collect();
            let count: i64 = c
                .query_row(
                    "SELECT COUNT(*) FROM qr_codes WHERE short_code=?1",
                    [&candidate],
                    |r| r.get(0),
                )
                .map_err(err)?;
            if count == 0 {
                break candidate;
            }
        })
    } else {
        None
    };
    let payload = match (worker_link.as_ref(), &base, &code) {
        (Some((_, payload, _)), _, _) => payload.clone(),
        (None, Some(b), Some(k)) => format!("{}/r/{}/", b.trim_end_matches('/'), k),
        _ => input.payload,
    };
    let status = if input.kind == "dynamic" {
        "pending"
    } else {
        "ready"
    };
    let tx = c.transaction().map_err(err)?;
    let design_json = serde_json::to_string(&input.design).map_err(err)?;
    tx.execute("INSERT INTO qr_codes(id,title,kind,qr_type,payload,target,short_code,status,created_at,design_json) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",params![id,title,input.kind,input.qr_type,payload,input.target,code,status,chrono::Utc::now().to_rfc3339(),design_json]).map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(id)
}
#[tauri::command]
fn update_target(s: State<'_, Database>, id: String, target: String) -> Result<()> {
    valid_url(&target)?;
    let (kind, payload, code, old): (String, String, Option<String>, String) = db(&s)?
        .query_row("SELECT kind,payload,short_code,target FROM qr_codes WHERE id=?1 AND deleted_at IS NULL", [&id], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))
        .map_err(|_| "QR bulunamadı.".to_string())?;
    if kind == "dynamic" && REDIRECT_SERVICE_URL.is_some() && is_worker_link(&payload) {
        let code = code.ok_or("Dinamik QR kodu bulunamadı.")?;
        let token = link_credential(&code)?
            .get_password()
            .map_err(|_| "Bu dinamik QR için yönetim anahtarı bulunamadı.".to_string())?;
        worker_api(
            Method::PUT,
            &format!("/api/links/{code}"),
            Some(&token),
            Some(serde_json::json!({"target":target})),
        )?;
    }
    let mut c = db(&s)?;
    let tx = c.transaction().map_err(err)?;
    if old == target {
        return Ok(());
    }
    tx.execute(
        "UPDATE qr_codes SET target=?1,status='pending' WHERE id=?2",
        params![target, id],
    )
    .map_err(err)?;
    tx.execute(
        "INSERT INTO link_history(qr_id,old_target,new_target,changed_at) VALUES(?1,?2,?3,?4)",
        params![id, old, target, chrono::Utc::now().to_rfc3339()],
    )
    .map_err(err)?;
    tx.commit().map_err(err)
}
#[tauri::command]
fn link_history(s: State<'_, Database>, id: String) -> Result<Vec<(String, String, String)>> {
    let c = db(&s)?;
    let mut q=c.prepare("SELECT old_target,new_target,changed_at FROM link_history WHERE qr_id=?1 ORDER BY id DESC").map_err(err)?;
    q.query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)
}
#[tauri::command]
fn set_favorite(s: State<'_, Database>, id: String, favorite: bool) -> Result<()> {
    db(&s)?
        .execute(
            "UPDATE qr_codes SET favorite=?1 WHERE id=?2",
            params![favorite, id],
        )
        .map_err(err)?;
    Ok(())
}
#[tauri::command]
fn trash_qr(s: State<'_, Database>, id: String, restore: bool) -> Result<()> {
    let value = if restore {
        None
    } else {
        Some(chrono::Utc::now().to_rfc3339())
    };
    db(&s)?
        .execute(
            "UPDATE qr_codes SET deleted_at=?1 WHERE id=?2",
            params![value, id],
        )
        .map_err(err)?;
    Ok(())
}
fn purge_local_qr(c: &mut Connection, id: &str) -> Result<()> {
    let tx = c.transaction().map_err(err)?;
    let exists: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM qr_codes WHERE id=?1 AND deleted_at IS NOT NULL",
            [id],
            |r| r.get(0),
        )
        .map_err(err)?;
    if exists == 0 {
        return Err("Çöp kutusunda QR bulunamadı.".into());
    }
    // History must be removed before the parent because foreign keys are enabled.
    tx.execute("DELETE FROM link_history WHERE qr_id=?1", [id])
        .map_err(err)?;
    tx.execute(
        "DELETE FROM qr_codes WHERE id=?1 AND deleted_at IS NOT NULL",
        [id],
    )
    .map_err(err)?;
    tx.commit().map_err(err)
}
#[tauri::command]
fn delete_qr_permanently(s: State<'_, Database>, id: String) -> Result<()> {
    let (kind, code, payload): (String, Option<String>, String) = db(&s)?
        .query_row(
            "SELECT kind,short_code,payload FROM qr_codes WHERE id=?1 AND deleted_at IS NOT NULL",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| "Çöp kutusunda QR bulunamadı.".to_string())?;
    if kind == "dynamic" && REDIRECT_SERVICE_URL.is_some() && is_worker_link(&payload) {
        let code = code.as_deref().ok_or("Dinamik QR kodu bulunamadı.")?;
        let token = link_credential(code)?
            .get_password()
            .map_err(|_| "Bu dinamik QR için yönetim anahtarı bulunamadı.".to_string())?;
        worker_api(
            Method::DELETE,
            &format!("/api/links/{code}"),
            Some(&token),
            None,
        )?;
        let mut connection = db(&s)?;
        purge_local_qr(&mut connection, &id)?;
        let _ = link_credential(code)?.delete_credential();
        return Ok(());
    }
    if kind == "dynamic" {
        let (owner, repo): (String, String) = db(&s)?
            .query_row("SELECT owner,repo FROM hosting WHERE id=1", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .map_err(|_| "GitHub bağlantısı bulunamadı.".to_string())?;
        let code = code.ok_or("Dinamik QR kodu bulunamadı.")?;
        let token = credential()?.get_password().map_err(|_| {
            "GitHub anahtarı bulunamadı; kalıcı silmeden önce yeniden bağlayın.".to_string()
        })?;
        let c = client()?;
        let path = format!("/repos/{owner}/{repo}/contents/r/{code}/index.html");
        let (status, old) = github(&c, &token, Method::GET, &path, None)?;
        if status.is_success() {
            let sha = old["sha"]
                .as_str()
                .ok_or("Yayımlanmış sayfa kimliği alınamadı.")?;
            let (deleted, _) = github(
                &c,
                &token,
                Method::DELETE,
                &path,
                Some(serde_json::json!({"message":format!("Delete QR {code}"),"sha":sha})),
            )?;
            if !deleted.is_success() {
                return Err(
                    "GitHub yönlendirmesi silinemedi. İzinleri kontrol edip yeniden deneyin."
                        .into(),
                );
            }
        } else if status != StatusCode::NOT_FOUND {
            return Err("GitHub yönlendirmesine ulaşılamadı. Daha sonra yeniden deneyin.".into());
        }
    }
    let mut connection = db(&s)?;
    purge_local_qr(&mut connection, &id)
}
fn client() -> Result<Client> {
    Client::builder()
        .user_agent("Qrafter Desktop")
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(err)
}
fn github(
    c: &Client,
    token: &str,
    method: Method,
    path: &str,
    body: Option<serde_json::Value>,
) -> Result<(StatusCode, serde_json::Value)> {
    let mut request = c
        .request(method, format!("https://api.github.com{path}"))
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28");
    if let Some(body) = body {
        request = request.json(&body)
    }
    let response = request.send().map_err(err)?;
    let status = response.status();
    Ok((status, response.json().map_err(err)?))
}
#[tauri::command]
fn connect_github(s: State<'_, Database>, token: String) -> Result<Hosting> {
    let token = token.trim();
    if token.is_empty() {
        return Err("GitHub anahtarı boş olamaz.".into());
    }
    let c = client()?;
    let (status, user) = github(&c, token, Method::GET, "/user", None)?;
    if !status.is_success() {
        return Err("GitHub anahtarı doğrulanamadı.".into());
    }
    let owner = user["login"]
        .as_str()
        .ok_or("GitHub kullanıcı adı alınamadı.")?
        .to_string();
    let repo = "qrafter-links".to_string();
    let base_url = format!("https://{owner}.github.io/{repo}");
    {
        let connection = db(&s)?;
        let old: Option<String> = connection
            .query_row("SELECT base_url FROM hosting WHERE id=1", [], |r| r.get(0))
            .optional()
            .map_err(err)?;
        let count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM qr_codes WHERE kind='dynamic'",
                [],
                |r| r.get(0),
            )
            .map_err(err)?;
        if count > 0 && old.as_deref() != Some(&base_url) {
            return Err(
                "Basılı dinamik QR adreslerini korumak için GitHub hesabı değiştirilemez.".into(),
            );
        }
    }
    let path = format!("/repos/{owner}/{repo}");
    let (status, existing) = github(&c, token, Method::GET, &path, None)?;
    let repository = if status == StatusCode::NOT_FOUND {
        let (created, created_repo) = github(
            &c,
            token,
            Method::POST,
            "/user/repos",
            Some(
                serde_json::json!({"name":repo,"private":false,"auto_init":true,"description":"Qrafter QR redirects"}),
            ),
        )?;
        if !created.is_success() {
            return Err("Depo oluşturulamadı. Anahtar izinlerini kontrol edin.".into());
        }
        created_repo
    } else if !status.is_success() {
        return Err("Depoya erişilemedi.".into());
    } else if existing["private"].as_bool() == Some(true) {
        return Err("qrafter-links deposu herkese açık olmalıdır.".into());
    } else {
        existing
    };
    let branch = repository["default_branch"]
        .as_str()
        .ok_or("Depo ana dalı bulunamadı.")?;
    let pages = format!("{path}/pages");
    let (status, _) = github(&c, token, Method::GET, &pages, None)?;
    if status == StatusCode::NOT_FOUND {
        let (created, _) = github(
            &c,
            token,
            Method::POST,
            &pages,
            Some(serde_json::json!({"source":{"branch":branch,"path":"/"}})),
        )?;
        if !created.is_success() {
            return Err("GitHub Pages açılamadı. Pages ve yönetim izni gerekli.".into());
        }
    } else if !status.is_success() {
        return Err("GitHub Pages durumu alınamadı.".into());
    }
    credential()?.set_password(token).map_err(err)?;
    db(&s)?.execute("INSERT INTO hosting VALUES(1,?1,?2,?3) ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,repo=excluded.repo,base_url=excluded.base_url",params![owner,repo,base_url]).map_err(err)?;
    Ok(Hosting {
        owner,
        repo,
        base_url,
        connected: true,
    })
}
fn redirect_page(target: &str, id: &str) -> Result<String> {
    valid_url(target)?;
    let attr = target
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('\'', "&#39;");
    let script = serde_json::to_string(target)
        .map_err(err)?
        .replace('<', "\\u003c")
        .replace('>', "\\u003e")
        .replace('&', "\\u0026");
    Ok(format!(
        "<!doctype html><html lang=\"tr\"><head><meta charset=\"utf-8\"><meta name=\"robots\" content=\"noindex,nofollow\"><meta http-equiv=\"refresh\" content=\"0;url={attr}\"><title>Yönlendiriliyor</title></head><body><p>Bağlantı açılıyor. <a href=\"{attr}\">Devam et</a></p><script>location.replace({script})</script><!-- qrafter:{id} --></body></html>"
    ))
}
#[tauri::command]
fn publish_qr(s: State<'_, Database>, id: String) -> Result<()> {
    let (code, target, payload) = {
        let c = db(&s)?;
        let (code,target,payload):(String,String,String)=c.query_row("SELECT short_code,target,payload FROM qr_codes WHERE id=?1 AND kind='dynamic' AND deleted_at IS NULL",[&id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).map_err(|_|"Dinamik QR bulunamadı.".to_string())?;
        (code, target, payload)
    };
    if REDIRECT_SERVICE_URL.is_some() {
        if is_worker_link(&payload) {
            db(&s)?
                .execute("UPDATE qr_codes SET status='published' WHERE id=?1", [&id])
                .map_err(err)?;
            return Ok(());
        }
    }
    let (owner, repo): (String, String) = db(&s)?
        .query_row("SELECT owner,repo FROM hosting WHERE id=1", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .map_err(|_| "Bu eski dinamik QR için GitHub bağlantısı bulunamadı.".to_string())?;
    let token = credential()?
        .get_password()
        .map_err(|_| "GitHub anahtarı bulunamadı; yeniden bağlayın.".to_string())?;
    let c = client()?;
    let path = format!("/repos/{owner}/{repo}/contents/r/{code}/index.html");
    let (status, old) = github(&c, &token, Method::GET, &path, None)?;
    if status != StatusCode::NOT_FOUND && !status.is_success() {
        return Err("Yayımlanmış sayfa okunamadı.".into());
    }
    let html = redirect_page(&target, &id)?;
    let mut body = serde_json::json!({"message":format!("Update QR {code}"),"content":base64::engine::general_purpose::STANDARD.encode(html)});
    if let Some(sha) = old["sha"].as_str() {
        body["sha"] = serde_json::json!(sha)
    }
    let (status, _) = github(&c, &token, Method::PUT, &path, Some(body))?;
    if !status.is_success() {
        return Err("Yönlendirme yayımlanamadı. GitHub izinlerini kontrol edin.".into());
    }
    db(&s)?
        .execute("UPDATE qr_codes SET status='publishing' WHERE id=?1", [id])
        .map_err(err)?;
    Ok(())
}
#[tauri::command]
fn check_publication(s: State<'_, Database>, id: String) -> Result<bool> {
    let (payload, target): (String, String) = db(&s)?
        .query_row(
            "SELECT payload,target FROM qr_codes WHERE id=?1 AND kind='dynamic'",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(err)?;
    if REDIRECT_SERVICE_URL.is_some() && is_worker_link(&payload) {
        let code: String = db(&s)?
            .query_row("SELECT short_code FROM qr_codes WHERE id=?1", [&id], |r| {
                r.get(0)
            })
            .map_err(err)?;
        let token = link_credential(&code)?
            .get_password()
            .map_err(|_| "Bu dinamik QR için yönetim anahtarı bulunamadı.".to_string())?;
        worker_api(
            Method::GET,
            &format!("/api/links/{code}/analytics"),
            Some(&token),
            None,
        )?;
        db(&s)?
            .execute("UPDATE qr_codes SET status='published' WHERE id=?1", [&id])
            .map_err(err)?;
        return Ok(true);
    }
    let response = client()?.get(payload).send().map_err(err)?;
    if !response.status().is_success() {
        return Ok(false);
    }
    let html = response.text().map_err(err)?;
    let published =
        html.contains(&format!("qrafter:{id}")) && html.contains(&target.replace('&', "&amp;"));
    if published {
        db(&s)?
            .execute("UPDATE qr_codes SET status='published' WHERE id=?1", [id])
            .map_err(err)?;
    }
    Ok(published)
}
#[tauri::command]
fn get_scan_count(s: State<'_, Database>, id: String) -> Result<Option<u64>> {
    let (kind, code, payload): (String, Option<String>, String) = db(&s)?
        .query_row(
            "SELECT kind,short_code,payload FROM qr_codes WHERE id=?1 AND deleted_at IS NULL",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| "QR bulunamadı.".to_string())?;
    if kind != "dynamic" || REDIRECT_SERVICE_URL.is_none() || !is_worker_link(&payload) {
        return Ok(None);
    }
    let code = code.ok_or("Dinamik QR kodu bulunamadı.")?;
    let token = link_credential(&code)?
        .get_password()
        .map_err(|_| "Bu dinamik QR için yönetim anahtarı bulunamadı.".to_string())?;
    let data = worker_api(
        Method::GET,
        &format!("/api/links/{code}/analytics"),
        Some(&token),
        None,
    )?;
    data["scans"]
        .as_u64()
        .map(Some)
        .ok_or_else(|| "Okutma sayısı alınamadı.".to_string())
}
fn initialize(path: &std::path::Path) -> Result<Connection> {
    let c = Connection::open(path).map_err(err)?;
    c.pragma_update(None, "journal_mode", "WAL").map_err(err)?;
    c.pragma_update(None, "foreign_keys", "ON").map_err(err)?;
    c.execute_batch("CREATE TABLE IF NOT EXISTS profile(id INTEGER PRIMARY KEY CHECK(id=1),first_name TEXT NOT NULL,last_name TEXT NOT NULL,birth_date TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS hosting(id INTEGER PRIMARY KEY CHECK(id=1),owner TEXT NOT NULL,repo TEXT NOT NULL,base_url TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS qr_codes(id TEXT PRIMARY KEY,title TEXT NOT NULL,kind TEXT NOT NULL,qr_type TEXT NOT NULL,payload TEXT NOT NULL,target TEXT,short_code TEXT UNIQUE,status TEXT NOT NULL,created_at TEXT NOT NULL,deleted_at TEXT,favorite INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS qr_created ON qr_codes(created_at DESC);
      CREATE TABLE IF NOT EXISTS link_history(id INTEGER PRIMARY KEY,qr_id TEXT NOT NULL REFERENCES qr_codes(id),old_target TEXT NOT NULL,new_target TEXT NOT NULL,changed_at TEXT NOT NULL);
      ").map_err(err)?;
    let version: i64 = c
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(err)?;
    if version < 2 {
        let has_design: bool = c
            .prepare("PRAGMA table_info(qr_codes)")
            .map_err(err)?
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(err)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(err)?
            .iter()
            .any(|name| name == "design_json");
        if !has_design {
            c.execute("ALTER TABLE qr_codes ADD COLUMN design_json TEXT NOT NULL DEFAULT '{\"density\":\"easy\",\"moduleShape\":\"square\",\"cornerShape\":\"rounded\",\"foreground\":\"#17213A\",\"background\":\"#FFFFFF\",\"cornerOuter\":\"#17213A\",\"cornerInner\":\"#17213A\"}'", []).map_err(err)?;
        }
        c.pragma_update(None, "user_version", 2).map_err(err)?;
    }
    Ok(c)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn upgrades_existing_library_without_losing_records() {
        let path =
            std::env::temp_dir().join(format!("qrafter-migration-{}.db", uuid::Uuid::new_v4()));
        {
            let old = Connection::open(&path).unwrap();
            old.execute_batch("CREATE TABLE qr_codes(id TEXT PRIMARY KEY,title TEXT NOT NULL,kind TEXT NOT NULL,qr_type TEXT NOT NULL,payload TEXT NOT NULL,target TEXT,short_code TEXT UNIQUE,status TEXT NOT NULL,created_at TEXT NOT NULL,deleted_at TEXT,favorite INTEGER NOT NULL DEFAULT 0);
                INSERT INTO qr_codes(id,title,kind,qr_type,payload,status,created_at) VALUES('old','Existing code','static','text','hello','ready','2026-01-01');
                PRAGMA user_version=1;").unwrap();
        }
        let upgraded = initialize(&path).unwrap();
        let design: String = upgraded
            .query_row(
                "SELECT design_json FROM qr_codes WHERE id='old'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let parsed: QrDesign = serde_json::from_str(&design).unwrap();
        assert!(matches!(parsed.density, QrDensity::Legacy(ref value) if value == "easy"));
        assert_eq!(parsed.corner_shape, "rounded");
        let version: i64 = upgraded
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(version, 2);
        drop(upgraded);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(path.with_extension("db-wal"));
        let _ = std::fs::remove_file(path.with_extension("db-shm"));
    }
    #[test]
    fn validates_slider_density_and_legacy_designs() {
        let mut design = QrDesign::default();
        design.density = QrDensity::Level(7);
        assert!(valid_design(&design).is_ok());
        design.density = QrDensity::Level(8);
        assert!(valid_design(&design).is_err());
        design.density = QrDensity::Legacy("hard".into());
        assert!(valid_design(&design).is_ok());
    }
    #[test]
    fn permanent_delete_requires_trash_and_removes_history() {
        let mut c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "PRAGMA foreign_keys=ON;
            CREATE TABLE qr_codes(id TEXT PRIMARY KEY,deleted_at TEXT);
            CREATE TABLE link_history(id INTEGER PRIMARY KEY,qr_id TEXT REFERENCES qr_codes(id));
            INSERT INTO qr_codes VALUES('active',NULL),('trashed','2026-01-01');
            INSERT INTO link_history(qr_id) VALUES('trashed');",
        )
        .unwrap();
        assert!(purge_local_qr(&mut c, "active").is_err());
        assert!(purge_local_qr(&mut c, "trashed").is_ok());
        let count: i64 = c
            .query_row(
                "SELECT COUNT(*) FROM qr_codes WHERE id='trashed'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let history: i64 = c
            .query_row("SELECT COUNT(*) FROM link_history", [], |r| r.get(0))
            .unwrap();
        assert_eq!((count, history), (0, 0));
    }
    #[test]
    fn redirects_accept_only_web_urls() {
        assert!(valid_url("https://example.com/card").is_ok());
        assert!(valid_url("javascript:alert(1)").is_err());
        assert!(valid_url("data:text/html,evil").is_err());
        assert!(valid_url("https://").is_err());
    }
    #[test]
    fn recognizes_old_worker_links_after_domain_change() {
        assert!(is_worker_link(
            "https://qrafter-redirect.siyamimerta.workers.dev/r/oldcode123"
        ));
        if let Some(base) = REDIRECT_SERVICE_URL {
            assert!(is_worker_link(&format!("{base}/pati-newcode123")));
        }
        assert!(!is_worker_link(
            "https://qrafter-redirect.siyamimerta.workers.dev.evil/r/fake"
        ));
    }
    #[test]
    fn redirect_target_cannot_break_out_of_html_or_script() {
        let html = redirect_page(
            "https://example.com/?x=</script><script>alert(1)</script>",
            "qr-1",
        )
        .unwrap();
        assert!(!html.contains("location.replace(\"https://example.com/?x=</script>"));
        assert!(html.contains("&lt;/script&gt;"));
        assert!(html.contains("\\u003c/script\\u003e"));
    }
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            let path = app.path().app_data_dir()?;
            fs::create_dir_all(&path)?;
            let connection =
                initialize(&path.join("qrafter.sqlite")).map_err(std::io::Error::other)?;
            app.manage(Database(Mutex::new(connection)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_snapshot,
            save_profile,
            create_qr,
            update_target,
            link_history,
            set_favorite,
            trash_qr,
            delete_qr_permanently,
            connect_github,
            publish_qr,
            check_publication,
            get_scan_count
        ])
        .run(tauri::generate_context!())
        .expect("Qrafter could not start");
}
