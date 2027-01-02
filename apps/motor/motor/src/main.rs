// Motor do WhatsApp do Bora Marca: um processo por número, sem navegador. Copiado do motor do Fuse Control
// (services/campanhas/motor) e reduzido ao que a agenda usa: conectar por QR Code ou código, receber texto e
// áudio de conversas individuais, "digitando..." e enviar texto. Grupos, status, histórico e agenda de contatos
// do celular ficam de fora de propósito.
//
// Conversa com o serviço (src/session.ts) por linhas JSON: pedidos na entrada ({"pedido":1,"op":"send",...}),
// respostas ({"id":1,"ok":...} ou {"id":1,"err":"..."}) e eventos ({"ev":"qr",...}) na saída.
// Uso: boramarca-motor <arquivo da sessão .db>. Fecha quando a entrada fecha.
use std::collections::HashMap;
use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::watch;
use whatsapp_rust::pair_code::PairCodeOptions;
use whatsapp_rust::prelude::*;
use whatsapp_rust::types::message::{MessageInfo, MessageSource};
use whatsapp_rust::wacore::store::DevicePropsOverride;
use whatsapp_rust::{ProfilePictureRequest, ProfilePictureTarget, ProfilePictureType};
use whatsapp_rust_tokio_transport::{BoxedStream, StreamDialer, TokioTransportError, TokioWebSocketTransportFactory};

type Res<T> = Result<T, String>;

// Avisos da biblioteca na saída de erros, sem números longos. Só liga com MOTOR_LOG (ex.: debug).
struct Log;
impl log::Log for Log {
    fn enabled(&self, _: &log::Metadata) -> bool {
        true
    }
    fn log(&self, r: &log::Record) {
        let text = format!("[motor] {} {}: {}", r.level(), r.target(), r.args());
        let safe: Vec<String> = text
            .split_inclusive(|c: char| !c.is_ascii_digit())
            .map(|p| if p.chars().filter(char::is_ascii_digit).count() >= 6 { "<num> ".into() } else { p.to_owned() })
            .collect();
        eprintln!("{}", safe.concat());
    }
    fn flush(&self) {}
}

// Tenta todos os endereços do WhatsApp (o padrão da biblioteca só tenta o primeiro), com prazo curto em cada um.
struct Dialer;
#[async_trait::async_trait]
impl StreamDialer for Dialer {
    async fn dial(&self, host: &str, port: u16) -> Result<BoxedStream, TokioTransportError> {
        let mut last = std::io::Error::other("sem endereço");
        let mut addrs: Vec<_> = tokio::net::lookup_host((host, port)).await?.collect();
        addrs.sort_by_key(|a| a.is_ipv6());
        for a in addrs {
            match tokio::time::timeout(Duration::from_secs(6), tokio::net::TcpStream::connect(a)).await {
                Ok(Ok(s)) => return Ok(Box::new(s)),
                Ok(Err(e)) => last = e,
                Err(_) => last = std::io::ErrorKind::TimedOut.into(),
            }
        }
        Err(last.into())
    }
}

fn out(v: Value) {
    let mut o = std::io::stdout().lock();
    let _ = writeln!(o, "{v}");
    let _ = o.flush();
}
fn text_err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

// Confirmações do servidor por id da mensagem. Podem chegar antes de o envio devolver o id.
struct Acks {
    seen: Mutex<HashMap<String, Option<String>>>,
    bump: watch::Sender<u64>,
}
impl Acks {
    fn add(&self, id: &str, error: Option<String>) {
        let mut seen = self.seen.lock().unwrap();
        if seen.len() > 1000 {
            seen.clear();
        }
        seen.insert(id.to_owned(), error);
        drop(seen);
        self.bump.send_modify(|n| *n += 1);
    }
    // Ok(true) = confirmada; Ok(false) = sem resposta no prazo (a mensagem já saiu: reenviar duplicaria).
    async fn wait(&self, id: &str) -> Res<bool> {
        let mut rx = self.bump.subscribe();
        let wait = async {
            loop {
                if let Some(error) = self.seen.lock().unwrap().remove(id) {
                    return error.map_or(Ok(true), |code| Err(format!("nack:{code}")));
                }
                if rx.changed().await.is_err() {
                    return Ok(false);
                }
            }
        };
        tokio::time::timeout(Duration::from_secs(20), wait).await.unwrap_or(Ok(false))
    }
}

// Só o número, sem o aparelho ("55119...:12" -> "55119...").
fn user(j: &Jid) -> String {
    j.user.split([':', '.']).next().unwrap_or("").to_owned()
}

// Telefone de um endereço (já é telefone, ou é um LID com telefone conhecido).
async fn phone_of(client: &Client, jid: &Jid) -> Option<String> {
    if jid.is_pn() {
        return Some(user(jid));
    }
    if !jid.is_lid() {
        return None;
    }
    let entry = client.get_lid_pn_entry(&Jid::lid(user(jid))).await.ok().flatten()?;
    Some(entry.phone_number.to_string())
}

async fn sender_phone(client: &Client, src: &MessageSource) -> Option<String> {
    match src.sender_alt.as_ref().filter(|a| a.is_pn()) {
        Some(a) if !src.sender.is_pn() => Some(user(a)),
        _ => phone_of(client, &src.sender).await,
    }
}

static MEDIA_DIR: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();
const AUDIO_MAX: u64 = 16 * 1024 * 1024;

// Baixa o áudio (até 16 MB) para a pasta da sessão; o serviço lê e apaga. Devolve o caminho.
async fn save_audio(client: &Client, id: &str, audio: &wa::message::AudioMessage) -> Option<String> {
    use whatsapp_rust::download::DownloadLimits;
    if audio.file_length.unwrap_or(0) > AUDIO_MAX {
        return None;
    }
    let bytes = client.download(audio, DownloadLimits::new(AUDIO_MAX + 1024 * 1024, AUDIO_MAX)).await.ok()?;
    let dir = MEDIA_DIR.get()?;
    let safe: String = id.chars().filter(|c| c.is_ascii_alphanumeric()).take(64).collect();
    let path = dir.join(&safe);
    let _ = tokio::fs::create_dir_all(dir).await;
    tokio::fs::write(&path, bytes).await.ok()?;
    Some(path.to_string_lossy().into_owned())
}

// Só mensagens que uma pessoa mandou na conversa individual. Imagem, figurinha etc. saem como "other", sem conteúdo.
async fn on_message(client: &Client, info: &MessageInfo, message: &wa::Message) {
    let src = &info.source;
    if src.is_from_me || !(src.chat.is_pn() || src.chat.is_lid()) {
        return;
    }
    let b = message.get_base_message();
    // Reação, edição, apagada e voto não são mensagem nova.
    if b.reaction_message.as_option().is_some() || b.protocol_message.as_option().is_some() || b.poll_update_message.as_option().is_some() {
        return;
    }
    let id = info.id.to_string();
    let mut v = json!({
        "ev": "msg", "id": id, "phone": sender_phone(client, src).await, "ts": info.timestamp.as_secs(),
        "name": (!info.push_name.is_empty()).then(|| info.push_name.to_string()), "type": "other",
    });
    if let Some(t) = b.text_content() {
        v["type"] = json!("text");
        v["body"] = json!(t.chars().take(4000).collect::<String>());
    } else if let Some(a) = b.audio_message.as_option() {
        v["type"] = json!("audio");
        v["mime"] = json!(a.mimetype);
        v["seconds"] = json!(a.seconds);
        v["file"] = json!(save_audio(client, &id, a).await);
    }
    out(v);
}

async fn on_event(event: &Event, client: &Client, acks: &Acks) {
    match event {
        Event::PairingQrCode(qr) => out(json!({"ev": "qr", "code": qr.code, "ms": qr.timeout.as_millis() as u64})),
        Event::PairingQrCodesExhausted(_) => out(json!({"ev": "qr_fim"})),
        Event::PairSuccess(_) => out(json!({"ev": "lido"})),
        Event::Connected(_) => {
            let me = client.pn().map(|j| user(&j));
            out(json!({"ev": "pronto", "me": me, "name": client.push_name(), "picture": null}));
            if let Some(jid) = client.pn() {
                let jid = Jid::pn(user(&jid));
                let request = ProfilePictureRequest::new(ProfilePictureTarget::Contact(&jid), ProfilePictureType::Preview);
                let picture = client.pictures().lookup(request).await.ok().and_then(|p| p.into_found());
                out(json!({"ev": "pronto", "me": me, "name": client.push_name(), "picture": picture.map(|p| p.url)}));
            }
        }
        Event::Disconnected(_) => out(json!({"ev": "caiu"})),
        Event::ConnectFailure(f) => out(json!({"ev": "falha", "msg": format!("{:?}", f.reason)})),
        Event::LoggedOut(_) => out(json!({"ev": "saiu"})),
        Event::StreamReplaced(_) => out(json!({"ev": "erro", "code": "replaced"})),
        Event::ClientOutdated(_) => out(json!({"ev": "erro", "code": "outdated"})),
        Event::TemporaryBan(_) => out(json!({"ev": "ban"})),
        Event::ServerAck(a) if a.class.as_deref() == Some("message") => acks.add(&a.id, a.error.clone()),
        Event::Messages(batch) => {
            for m in batch.messages.iter() {
                on_message(client, &m.info, &m.message).await;
            }
        }
        _ => {}
    }
}

async fn run(client: &Arc<Client>, acks: &Acks, req: &Value) -> Res<Value> {
    let get = |k: &str| req[k].as_str().unwrap_or("").to_owned();
    match req["op"].as_str().unwrap_or("") {
        // Código de 8 letras para digitar no mesmo celular (Aparelhos conectados > Conectar com número de telefone).
        "pair" => {
            client.cancel_pair_code().await;
            let options = PairCodeOptions { phone_number: get("phone"), ..Default::default() };
            Ok(json!({"code": client.pair_with_code(options).await.map_err(text_err)?}))
        }
        // O número existe no WhatsApp? Devolve como o WhatsApp o conhece (ex.: celular antigo sem o 9º dígito).
        "check" => {
            let found = client.contacts().is_on_whatsapp(&[Jid::pn(get("phone"))]).await.map_err(text_err)?;
            let Some(r) = found.into_iter().next().filter(|r| r.is_registered) else {
                return Ok(json!({"exists": false}));
            };
            let pn = if r.jid.is_pn() { Some(user(&r.jid)) } else { r.pn_jid.as_ref().map(user) };
            Ok(json!({"exists": true, "phone": pn}))
        }
        "typing" => {
            let jid = Jid::pn(get("to"));
            client.chatstate().send_composing(&jid).await.map_err(text_err)?;
            tokio::time::sleep(Duration::from_millis(req["ms"].as_u64().unwrap_or(0).min(15000))).await;
            let _ = client.chatstate().send_paused(&jid).await;
            Ok(json!({}))
        }
        "send" => {
            let sent = client.send_message(Jid::pn(get("to")), wa::Message::text(get("text"))).await.map_err(text_err)?;
            let id = sent.message_id.to_string();
            Ok(json!({"confirmed": acks.wait(&id).await?, "id": id}))
        }
        "logout" => {
            let _ = client.logout().await;
            Ok(json!({}))
        }
        op => Err(format!("pedido desconhecido: {op}")),
    }
}

#[tokio::main(worker_threads = 2)]
async fn main() {
    let _ = log::set_logger(&Log);
    log::set_max_level(std::env::var("MOTOR_LOG").ok().and_then(|l| l.parse().ok()).unwrap_or(log::LevelFilter::Off));
    let db = std::env::args().nth(1).expect("uso: boramarca-motor <sessao.db>");
    let _ = MEDIA_DIR.set(std::path::Path::new(&db).parent().map(|p| p.join("midia")).unwrap_or_else(|| "midia".into()));
    if let Err(e) = start(&db).await {
        out(json!({"ev": "erro", "code": "start", "msg": e}));
        std::process::exit(1);
    }
    // Pedidos e eventos em andamento não seguram o fechamento.
    std::process::exit(0);
}

// Versão atual do WhatsApp Web, lida de connect.facebook.net (mesmo número, é a fonte que a biblioteca usa no navegador).
// A fonte padrão (web.whatsapp.com/sw.js) responde 429 para o servidor e, sem ela, o QR Code nunca vem.
async fn web_version() -> Option<(u32, u32, u32)> {
    use whatsapp_rust::http::{HttpClient, HttpRequest, UreqHttpClient};
    let req = HttpRequest::get("https://connect.facebook.net/en_US/sdk.js");
    let res = tokio::time::timeout(Duration::from_secs(15), UreqHttpClient::new().execute(req)).await.ok()?.ok()?;
    whatsapp_rust::version::parse_meta_sdk_js(std::str::from_utf8(&res.body).ok()?)
}

async fn start(db: &str) -> Res<()> {
    let acks = Arc::new(Acks { seen: Mutex::default(), bump: watch::channel(0).0 });
    let on_acks = acks.clone();
    let store = SqliteStore::open(db).await.map_err(text_err)?;
    // A versão vale enquanto o processo estiver aberto; se o WhatsApp a recusar ("outdated"), o serviço reabre o motor.
    let mut bot = Bot::builder()
        .with_backend(store)
        .with_transport_factory(TokioWebSocketTransportFactory::new().with_dialer(Dialer))
        .with_device_props(
            DevicePropsOverride::new()
                .with_os("Bora Marca".to_owned())
                .with_platform_type(wa::device_props::PlatformType::DESKTOP),
        )
        .skip_history_sync()
        .on_event(move |event, client| {
            let acks = on_acks.clone();
            async move { on_event(&event, &client, &acks).await }
        });
    if let Some(v) = web_version().await {
        bot = bot.with_version(v);
    }
    let bot = bot.build().await.map_err(text_err)?;
    let mut handle = bot.spawn();
    let client = handle.client();
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    loop {
        tokio::select! {
            _ = &mut handle => return Ok(()),
            line = lines.next_line() => {
                let Ok(Some(line)) = line else { break };
                let Ok(req) = serde_json::from_str::<Value>(&line) else { continue };
                let (client, acks) = (client.clone(), acks.clone());
                tokio::spawn(async move {
                    let id = req["pedido"].clone();
                    // Uma falha interna no pedido também precisa de resposta; sem isto o serviço espera até o prazo acabar.
                    out(match tokio::spawn(async move { run(&client, &acks, &req).await }).await {
                        Ok(Ok(ok)) => json!({"id": id, "ok": ok}),
                        Ok(Err(err)) => json!({"id": id, "err": err}),
                        Err(e) => json!({"id": id, "err": format!("falha interna: {e}")}),
                    });
                });
            }
        }
    }
    let _ = tokio::time::timeout(Duration::from_secs(8), handle.shutdown()).await;
    Ok(())
}
