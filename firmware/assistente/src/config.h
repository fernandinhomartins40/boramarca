// Pinos e ajustes do assistente (ESP32-S3-DevKitC-1). Ligações completas: README.md.
#pragma once

#define BM_API "https://api.boramarca.com.br/v1"
#define BM_FIRMWARE "assistente-1.0.0"

// Microfone I2S INMP441 (L/R no GND = canal esquerdo).
#define MIC_SCK 5
#define MIC_WS 4
#define MIC_SD 6

// Amplificador I2S MAX98357A + alto-falante 4–8 Ω / 3 W.
#define SPK_BCLK 15
#define SPK_LRC 16
#define SPK_DIN 7

// Botão para falar (o BOOT da placa já serve; outro botão: entre este pino e o GND).
#define BUTTON_PIN 0
// LED RGB da própria placa (GPIO48 na DevKitC-1 v1.0; GPIO38 na v1.1).
#define LED_PIN 48

// 1 = palavra de ativação (ESP-SR WakeNet; exige os modelos na partição "model", README.md).
#define BM_WAKE_WORD 1

#define SAMPLE_RATE 16000
// Fala mais longa aceita (a API recebe até ~18 s em 16 kHz/16 bits).
#define MAX_RECORD_SECONDS 8
// Silêncio que encerra a gravação, depois que a pessoa começou a falar.
#define SILENCE_END_MS 1200
// Ganho digital do microfone (o INMP441 é baixo em 16 bits).
#define MIC_GAIN 4
// Volume do alto-falante, 0–100.
#define SPEAKER_VOLUME 70
// Intervalo entre perguntas "tem algo para avisar?" à API.
#define POLL_EVERY_MS 4000
