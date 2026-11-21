// Bora Marca — assistente de voz (ESP32-S3). Protocolo: packages/shared/src/assistant.ts.
//
// 1. Sem Wi-Fi: abre a rede "Bora Marca Assistente" (WiFiManager) para escolher o Wi-Fi do local.
// 2. Sem token: pede um código (POST /assistant/pair), fala o código e espera a pessoa digitá-lo
//    no app (Ajustes › Assistente); recebe o token em POST /assistant/pair/poll e guarda na NVS.
// 3. Vinculado: a cada POLL_EVERY_MS pergunta GET /assistant/next e fala o aviso (Decisão ou
//    próxima cliente). Numa Decisão, escuta a resposta logo em seguida.
// 4. Botão ou palavra de ativação: grava a fala, manda em POST /assistant/voice e toca a resposta.
// Segurar o botão 10 s apaga o Wi-Fi e o vínculo.
#include <Arduino.h>
#include <ArduinoJson.h>
#include <ESP_I2S.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <WiFiManager.h>
#include "certs.h"
#include "config.h"
#if BM_WAKE_WORD
#include <ESP_SR.h>
#endif

static I2SClass mic;
static I2SClass spk;
static Preferences prefs;
static String token;
static volatile bool wakeHeard = false;

// ---------- LED ----------
static void led(uint8_t r, uint8_t g, uint8_t b) { rgbLedWrite(LED_PIN, r, g, b); }
static void ledIdle() { led(0, 0, 0); }
static void ledListening() { led(0, 40, 0); }  // verde: ouvindo
static void ledThinking() { led(30, 0, 40); }  // violeta: pensando
static void ledSpeaking() { led(0, 0, 40); }   // azul: falando
static void ledError() { led(40, 0, 0); }      // vermelho: erro

// ---------- HTTP ----------
static WiFiClientSecure tls;

static bool begin(HTTPClient &http, const String &path) {
  tls.setCACert(ROOT_CAS);
  http.setTimeout(30000);
  http.setReuse(false);
  if (!http.begin(tls, String(BM_API) + path)) return false;
  if (token.length()) http.addHeader("Authorization", "Bearer " + token);
  return true;
}

/** 401 = o aparelho foi desconectado no app: volta a pedir código. */
static void forgetIfUnauthorized(int code) {
  if (code != 401 || !token.length()) return;
  Serial.println("[bm] token recusado: novo vínculo");
  token = "";
  prefs.remove("token");
}

static int postJson(const String &path, const JsonDocument &body, JsonDocument &out) {
  HTTPClient http;
  if (!begin(http, path)) return -1;
  http.addHeader("Content-Type", "application/json");
  String payload;
  serializeJson(body, payload);
  int code = http.POST(payload);
  if (code > 0) deserializeJson(out, http.getString());
  http.end();
  return code;
}

// ---------- Áudio: tocar WAV vindo da API ----------
static uint32_t le32(const uint8_t *p) { return p[0] | p[1] << 8 | p[2] << 16 | (uint32_t)p[3] << 24; }
static uint16_t le16(const uint8_t *p) { return p[0] | p[1] << 8; }

static bool readFull(Stream &s, uint8_t *buf, size_t n, uint32_t timeoutMs = 5000) {
  size_t got = 0;
  uint32_t t0 = millis();
  while (got < n && millis() - t0 < timeoutMs) {
    int k = s.readBytes(buf + got, n - got);
    if (k > 0) got += k, t0 = millis();
    else delay(2);
  }
  return got == n;
}

/** Toca o WAV PCM 16 bits do corpo da resposta, direto do stream, ajustando a taxa do I2S. */
static void playWavStream(HTTPClient &http) {
  Stream &s = *http.getStreamPtr();
  uint8_t h[12];
  if (!readFull(s, h, 12) || memcmp(h, "RIFF", 4) || memcmp(h + 8, "WAVE", 4)) return;
  uint32_t rate = 24000;
  uint16_t channels = 1;
  for (;;) {  // chunks até "data"
    uint8_t c[8];
    if (!readFull(s, c, 8)) return;
    uint32_t len = le32(c + 4);
    if (!memcmp(c, "fmt ", 4)) {
      uint8_t f[40];
      if (len > sizeof(f) || !readFull(s, f, len)) return;
      channels = le16(f + 2);
      rate = le32(f + 4);
    } else if (!memcmp(c, "data", 4)) {
      break;
    } else {
      uint8_t skip[64];
      while (len) {
        size_t n = min<size_t>(len, sizeof(skip));
        if (!readFull(s, skip, n)) return;
        len -= n;
      }
    }
  }
  spk.configureTX(rate, I2S_DATA_BIT_WIDTH_16BIT,
                  channels == 2 ? I2S_SLOT_MODE_STEREO : I2S_SLOT_MODE_MONO);
  ledSpeaking();
  static int16_t buf[1024];
  for (;;) {
    int n = s.readBytes((uint8_t *)buf, sizeof(buf));
    if (n <= 0) {
      if (!http.connected() && !s.available()) break;
      delay(2);
      continue;
    }
    for (int i = 0; i < n / 2; i++) buf[i] = (int32_t)buf[i] * SPEAKER_VOLUME / 100;
    spk.write((uint8_t *)buf, n & ~1);
  }
  // Silêncio no fim para não estalar.
  memset(buf, 0, sizeof(buf));
  spk.write((uint8_t *)buf, sizeof(buf));
  ledIdle();
}

/** Fala `text` (POST /assistant/speech). Antes do vínculo usa o segredo do pareamento. */
static bool say(const String &text, const String &pairingSecret = "") {
  HTTPClient http;
  if (!begin(http, "/assistant/speech")) return false;
  http.addHeader("Content-Type", "application/json");
  if (pairingSecret.length()) http.addHeader("x-pairing-secret", pairingSecret);
  JsonDocument b;
  b["text"] = text;
  String payload;
  serializeJson(b, payload);
  int code = http.POST(payload);
  if (code == 200) playWavStream(http);
  else forgetIfUnauthorized(code);
  http.end();
  return code == 200;
}

static void beep(uint16_t hz, uint16_t ms) {
  spk.configureTX(SAMPLE_RATE, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO);
  static int16_t buf[256];
  uint32_t total = SAMPLE_RATE * ms / 1000, t = 0;
  while (t < total) {
    size_t n = min<uint32_t>(256, total - t);
    for (size_t i = 0; i < n; i++, t++)
      buf[i] = (t * hz * 2 / SAMPLE_RATE) % 2 ? 3000 : -3000;
    spk.write((uint8_t *)buf, n * 2);
  }
}

// ---------- Áudio: gravar a fala ----------
static uint8_t *wav = nullptr;  // PSRAM: cabeçalho + PCM
static const size_t WAV_MAX = 44 + SAMPLE_RATE * 2 * MAX_RECORD_SECONDS;

static void wavHeader(uint8_t *p, uint32_t dataLen) {
  auto w32 = [&](int o, uint32_t v) { p[o] = v, p[o + 1] = v >> 8, p[o + 2] = v >> 16, p[o + 3] = v >> 24; };
  auto w16 = [&](int o, uint16_t v) { p[o] = v, p[o + 1] = v >> 8; };
  memcpy(p, "RIFF", 4), w32(4, 36 + dataLen), memcpy(p + 8, "WAVEfmt ", 8);
  w32(16, 16), w16(20, 1), w16(22, 1), w32(24, SAMPLE_RATE), w32(28, SAMPLE_RATE * 2);
  w16(32, 2), w16(34, 16), memcpy(p + 36, "data", 4), w32(40, dataLen);
}

/**
 * Grava até MAX_RECORD_SECONDS; para após SILENCE_END_MS de silêncio depois de começar a falar
 * (ou ao soltar o botão, se foi pelo botão). Devolve o tamanho do WAV.
 */
static size_t record(bool byButton) {
  ledListening();
  int16_t *pcm = (int16_t *)(wav + 44);
  size_t limit = SAMPLE_RATE * MAX_RECORD_SECONDS, n = 0;
  uint32_t lastVoice = millis(), start = millis();
  bool spoke = false;
  int16_t chunk[512];
  while (n < limit) {
    size_t got = mic.readBytes((char *)chunk, sizeof(chunk)) / 2;
    int32_t peak = 0;
    for (size_t i = 0; i < got && n < limit; i++) {
      int32_t v = constrain((int32_t)chunk[i] * MIC_GAIN, -32768, 32767);
      pcm[n++] = v;
      peak = max(peak, abs(v));
    }
    if (peak > 2500) spoke = true, lastVoice = millis();
    if (byButton && digitalRead(BUTTON_PIN) == HIGH && millis() - start > 400) break;
    if (!byButton && spoke && millis() - lastVoice > SILENCE_END_MS) break;
    if (!byButton && !spoke && millis() - start > 5000) break;  // ninguém falou
  }
  ledThinking();
  wavHeader(wav, n * 2);
  return 44 + n * 2;
}

/** Manda a fala (POST /assistant/voice[?decisionId=]) e toca a resposta. */
static void ask(bool byButton, const String &decisionId = "") {
#if BM_WAKE_WORD
  ESP_SR.pause();
#endif
  beep(1200, 80);
  size_t len = record(byButton);
  if (len < 44 + SAMPLE_RATE / 2) {  // menos de 0,25 s
    ledIdle();
  } else {
    HTTPClient http;
    String path = "/assistant/voice";
    if (decisionId.length()) path += "?decisionId=" + decisionId;
    if (begin(http, path)) {
      http.addHeader("Content-Type", "audio/wav");
      const char *keys[] = {"x-bora-intent", "x-bora-transcript"};
      http.collectHeaders(keys, 2);
      int code = http.POST(wav, len);
      Serial.printf("[bm] voz %d intent=%s\n", code, http.header("x-bora-intent").c_str());
      if (code == 200) playWavStream(http);
      else forgetIfUnauthorized(code), ledError(), delay(600), ledIdle();
      http.end();
    }
  }
#if BM_WAKE_WORD
  ESP_SR.resume();
#endif
}

// ---------- Vínculo ----------
static void pair() {
  JsonDocument body, res;
  body["hardwareId"] = WiFi.macAddress();
  body["firmware"] = BM_FIRMWARE;
  if (postJson("/assistant/pair", body, res) != 200) return ledError(), delay(5000);
  String code = res["code"].as<String>();
  String secret = res["pairingSecret"].as<String>();
  uint32_t every = res["pollEverySeconds"] | 3, until = millis() + (res["expiresInSeconds"] | 600) * 1000UL;
  String spoken;
  for (char c : code) spoken += String(c) + ", ";
  Serial.printf("[bm] código de vínculo: %s\n", code.c_str());
  uint32_t lastSaid = 0;
  while ((int32_t)(until - millis()) > 0) {
    if (!lastSaid || millis() - lastSaid > 30000) {
      say("Para conectar, abra o app Bora Marca, Ajustes, Assistente de voz, e digite o código: " +
              spoken + "Repetindo: " + spoken,
          secret);
      lastSaid = millis();
    }
    led(30, 20, 0);  // amarelo: esperando o código
    delay(every * 1000);
    JsonDocument pb, pr;
    pb["pairingSecret"] = secret;
    int st = postJson("/assistant/pair/poll", pb, pr);
    if (st == 410) return;  // expirou: pede outro
    if (st == 200 && pr["status"] == "paired") {
      token = pr["deviceToken"].as<String>();
      prefs.putString("token", token);
      ledIdle();
      say("Pronto! Assistente conectado. Aperte o botão ou diga Hi E S P para falar comigo.");
      return;
    }
  }
}

// ---------- Avisos ----------
static void pollAnnouncements() {
  HTTPClient http;
  if (!begin(http, "/assistant/next?wait=0")) return;
  int code = http.GET();
  if (code != 200) {
    forgetIfUnauthorized(code);
    http.end();
    return;
  }
  JsonDocument a;
  deserializeJson(a, http.getString());
  http.end();
  String kind = a["kind"] | "none";
  if (kind == "none") return;
  beep(880, 120), beep(1320, 160);
  if (!say(a["text"].as<String>())) return;
  if (kind == "decision") ask(false, a["decisionId"].as<String>());
}

// ---------- Palavra de ativação ----------
#if BM_WAKE_WORD
static void onSrEvent(sr_event_t event, int command_id, int phrase_id) {
  if (event == SR_EVENT_WAKEWORD) wakeHeard = true;
}
#endif

static void resetIfHeld() {
  uint32_t t0 = millis();
  while (digitalRead(BUTTON_PIN) == LOW) {
    if (millis() - t0 > 10000) {
      led(40, 0, 0);
      prefs.clear();
      WiFiManager().resetSettings();
      delay(500);
      ESP.restart();
    }
    delay(20);
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  ledThinking();
  prefs.begin("boramarca");
  token = prefs.getString("token", "");
  wav = (uint8_t *)ps_malloc(WAV_MAX);

  spk.setPins(SPK_BCLK, SPK_LRC, SPK_DIN);
  spk.begin(I2S_MODE_STD, 24000, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO);
  mic.setPins(MIC_SCK, MIC_WS, -1, MIC_SD);
  mic.setTimeout(1000);
  // INMP441 entrega 24 bits em palavras de 32; o I2S converte para 16 bits.
  mic.begin(I2S_MODE_STD, SAMPLE_RATE, I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_MONO, I2S_STD_SLOT_LEFT);
  mic.configureRX(SAMPLE_RATE, I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_MONO, I2S_RX_TRANSFORM_32_TO_16);

  WiFiManager wm;
  wm.setConfigPortalTimeout(600);
  wm.setTitle("Bora Marca");
  led(0, 0, 40);
  if (!wm.autoConnect("Bora Marca Assistente")) ESP.restart();
  ledIdle();
  if (!wav) Serial.println("[bm] sem PSRAM: a placa precisa ter 8 MB de PSRAM");

#if BM_WAKE_WORD
  ESP_SR.onEvent(onSrEvent);
  // Sem comandos: só a palavra de ativação ("Hi ESP", modelo WakeNet padrão).
  ESP_SR.begin(mic, nullptr, 0, SR_CHANNELS_MONO, SR_MODE_WAKEWORD);
#endif
}

void loop() {
  static uint32_t lastPoll = 0;
  if (WiFi.status() != WL_CONNECTED) {
    led(0, 0, 40);
    WiFi.reconnect();
    delay(3000);
    return;
  }
  if (!token.length()) return pair();
  if (digitalRead(BUTTON_PIN) == LOW) {
    delay(30);
    if (digitalRead(BUTTON_PIN) == LOW) {
      ask(true);
      resetIfHeld();
    }
  }
  if (wakeHeard) {
    wakeHeard = false;
    ask(false);
  }
  if (millis() - lastPoll > POLL_EVERY_MS) {
    lastPoll = millis();
    pollAnnouncements();
  }
  delay(20);
}
